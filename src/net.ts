// Online play.
// 1) Direct: WebRTC via PeerJS (lowest delay). The free public PeerJS server only
//    introduces the two browsers.
// 2) Relay fallback: if a direct connection can't be made (strict NAT, blocked
//    UDP), messages go through free public MQTT brokers over secure WebSockets.
// The host runs the real match; the guest sends input and draws the host's state.
import Peer from 'peerjs';
import type { DataConnection, PeerOptions } from 'peerjs';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { Dir, FxEvent, Sfx, Snapshot } from './game';

export type NetMsg =
  | { t: 's'; s: Snapshot; fx: FxEvent[]; sfx: Sfx[] }
  | { t: 'i'; d: Dir | null }
  | { t: 'b' } | { t: 'x' }
  | { t: 'pi'; ts: number } | { t: 'po'; ts: number }
  | { t: 'hi'; v: number }
  | { t: 'bye' };

// relay-only control messages
type RelayCtl = { t: 'rj'; sid: string; v: number } | { t: 'rw'; sid: string } | { t: 'busy'; sid: string };

const PREFIX = 'blastgrid-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PROTOCOL = 2;

// Free public brokers, tried in this order. The first uses port 443, which gets
// through most strict networks.
const BROKERS: { url: string; username?: string; password?: string }[] = [
  { url: 'wss://public.cloud.shiftr.io', username: 'public', password: 'public' },
  { url: 'wss://broker.emqx.io:8084/mqtt' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
];
const TOPIC = 'blastgrid/v2/';
const DIRECT_WAIT = 6000;   // ms before the guest also tries the relay
const GIVE_UP = 35000;      // ms before the guest gives up entirely
const RELAY_SILENCE = 7000; // ms without messages before a relay game counts as dropped

function newCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function cleanCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').slice(0, 4);
}

function query(name: string) {
  try { return new URLSearchParams(location.search).get(name); } catch { return null; }
}

function peerOptions(): PeerOptions {
  const o: PeerOptions = {
    debug: 0,
    config: {
      iceServers: [
        { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
        { urls: 'stun:stun.cloudflare.com:3478' },
        { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
      ],
    },
  };
  // ?peer=localhost:9000 points at a self-hosted PeerJS server (testing)
  const q = query('peer');
  if (q) { const [host, port] = q.split(':'); Object.assign(o, { host, port: Number(port || 9000), path: '/', secure: false }); }
  return o;
}

const SERVICE_ERR = "Can't reach the free connection services. Check your internet connection. (Online play doesn't work inside the Claude preview page, use the GitHub Pages link.)";
const BLOCKED_ERR = "Couldn't connect. Both the direct connection and the relay failed, so a network is probably blocking it (strict office or school Wi-Fi). Try another network, or a phone hotspot.";

export class Net {
  peer: Peer | null = null;
  conn: DataConnection | null = null;
  code = '';
  rtt = 0;
  open = false;
  mode: 'direct' | 'relay' | null = null;

  private brokers: MqttClient[] = [];
  private relayClient: MqttClient | null = null; // broker used by the running relay game
  private sid = Math.random().toString(36).slice(2, 10);
  private relaySid = '';                          // host: the guest we accepted over the relay
  private lastHeard = 0;
  private timers: number[] = [];
  private pingTimer: number | null = null;
  private peerDown = false;
  private relayUp = false;
  private relayFailed = false;
  private closed = false;

  onStatus: (text: string, kind?: 'info' | 'error') => void = () => {};
  onOpen: () => void = () => {};
  onMsg: (m: NetMsg) => void = () => {};
  onClose: (reason: string) => void = () => {};

  constructor(public role: 'host' | 'guest') {}

  private later(ms: number, fn: () => void) { this.timers.push(window.setTimeout(() => { if (!this.closed) fn(); }, ms)); }

  // ======================= host =======================
  host(attempt = 0) {
    this.code = newCode();
    this.onStatus('Getting a room code…');
    const peer = new Peer(PREFIX + this.code, peerOptions());
    this.peer = peer;
    peer.on('open', () => { this.peerDown = false; this.hostWaiting(); });
    peer.on('connection', c => {
      if (this.open) { c.on('open', () => c.close()); return; }
      if (this.conn) { try { this.conn.close(); } catch { /* ignore */ } }
      this.onStatus('Someone is joining…');
      this.bindDirect(c);
    });
    peer.on('disconnected', () => {
      if (this.peer !== peer || peer.destroyed) return;
      this.later(1500, () => { if (this.peer === peer && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch { /* ignore */ } });
    });
    peer.on('error', err => {
      const type = (err as { type?: string }).type;
      if (type === 'unavailable-id' && attempt < 5 && !this.open) {
        // code taken: start over with a fresh one
        peer.destroy();
        for (const b of this.brokers) { try { b.end(true); } catch { /* ignore */ } }
        this.brokers = []; this.relayUp = false; this.relayFailed = false;
        this.host(attempt + 1);
        return;
      }
      if (this.open) return;
      if (type === 'server-error' || type === 'socket-error' || type === 'socket-closed' || type === 'network' || type === 'disconnected') {
        this.peerDown = true;
        if (!this.relayUp && this.relayFailed) this.fail(SERVICE_ERR);
        return;
      }
      // a joiner's failed attempt never closes the room; the relay may still pick them up
    });
    this.startRelayHost();
  }

  private hostWaiting() {
    if (!this.open) this.onStatus('Waiting for your opponent to join…');
  }

  private startRelayHost() {
    let pending = BROKERS.length;
    const done = (ok: boolean) => {
      pending--;
      if (ok && !this.relayUp) { this.relayUp = true; if (this.peerDown) this.hostWaiting(); }
      if (pending === 0 && !this.relayUp) { this.relayFailed = true; if (this.peerDown && !this.open) this.fail(SERVICE_ERR); }
    };
    for (const b of BROKERS) {
      const c = this.connectBroker(b, ok => done(ok));
      if (!c) { done(false); continue; }
      c.on('connect', () => c.subscribe(this.topic('h')));
      c.on('message', (_t, buf) => this.onRelayRaw(c, buf));
    }
  }

  // ======================= guest =======================
  join(code: string) {
    this.code = cleanCode(code);
    this.onStatus(`Connecting to ${this.code}…`);
    let directDead = false;
    const goRelay = (why: string) => {
      if (this.open || this.brokers.length) return;
      this.onStatus(why);
      this.startRelayGuest();
    };
    const peer = new Peer(peerOptions());
    this.peer = peer;
    peer.on('open', () => {
      const c = peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
      this.bindDirect(c, () => { directDead = true; goRelay('Direct connection blocked, trying the relay…'); });
    });
    peer.on('error', err => {
      if (this.open) return;
      const type = (err as { type?: string }).type;
      directDead = true;
      goRelay(type === 'peer-unavailable' ? `Looking for game ${this.code}…` : 'Trying the relay…');
    });
    this.later(DIRECT_WAIT, () => { if (!this.open) goRelay('Direct connection is slow, also trying the relay…'); });
    this.later(GIVE_UP, () => {
      if (this.open) return;
      if (this.relayUp) this.fail(`No game found with code ${this.code}, or your friend's network blocks it. Check the code and that your friend is still on the waiting screen.`);
      else if (this.relayFailed && directDead) this.fail(SERVICE_ERR);
      else this.fail(BLOCKED_ERR);
    });
  }

  private startRelayGuest() {
    let pending = BROKERS.length;
    // try brokers one after another so both players end up on the same one when possible
    const tryNext = (i: number) => {
      if (this.open || this.closed) return;
      if (i >= BROKERS.length) { if (!this.relayUp) this.relayFailed = true; return; }
      const c = this.connectBroker(BROKERS[i], ok => {
        pending--;
        if (!ok) { tryNext(i + 1); return; }
        this.relayUp = true;
      });
      if (!c) { tryNext(i + 1); return; }
      c.on('connect', () => {
        c.subscribe(this.topic('g/' + this.sid), () => {
          // knock until the host answers (it may still be connecting to the broker)
          const knock = () => {
            if (this.open || this.closed || !c.connected) return;
            c.publish(this.topic('h'), JSON.stringify({ t: 'rj', sid: this.sid, v: PROTOCOL } as RelayCtl), { qos: 1 });
            this.later(1500, knock);
          };
          knock();
          // no answer on this broker after a while: also try the next one
          this.later(6000, () => { if (!this.open) tryNext(i + 1); });
        });
      });
      c.on('message', (_t, buf) => this.onRelayRaw(c, buf));
    };
    tryNext(0);
    void pending;
  }

  // ======================= shared =======================
  private topic(suffix: string) { return TOPIC + this.code + '/' + suffix; }

  private connectBroker(b: (typeof BROKERS)[number], result: (ok: boolean) => void): MqttClient | null {
    let settled = false;
    const settle = (ok: boolean) => { if (!settled) { settled = true; result(ok); } };
    try {
      const c = mqtt.connect(b.url, {
        username: b.username, password: b.password,
        clientId: 'bg-' + this.sid + '-' + Math.random().toString(36).slice(2, 6),
        connectTimeout: 8000, reconnectPeriod: 2000, keepalive: 20, clean: true,
      });
      this.brokers.push(c);
      c.on('connect', () => settle(true));
      c.on('error', () => settle(false));
      this.later(9000, () => { if (!c.connected) { settle(false); } });
      return c;
    } catch {
      return null;
    }
  }

  private onRelayRaw(c: MqttClient, buf: Uint8Array) {
    let m: (NetMsg | RelayCtl) & { sid?: string };
    try { m = JSON.parse(new TextDecoder().decode(buf)); } catch { return; }
    if (this.role === 'host') {
      if (m.t === 'rj') {
        if (this.open && this.mode === 'relay' && m.sid === this.relaySid) { c.publish(this.topic('g/' + m.sid), JSON.stringify({ t: 'rw', sid: m.sid }), { qos: 1 }); return; }
        if (this.open) { c.publish(this.topic('g/' + m.sid), JSON.stringify({ t: 'busy', sid: m.sid }), { qos: 1 }); return; }
        if (m.v !== PROTOCOL) { c.publish(this.topic('g/' + m.sid), JSON.stringify({ t: 'hi', v: PROTOCOL }), { qos: 1 }); return; }
        // accept this player over the relay
        if (this.conn) { try { this.conn.close(); } catch { /* ignore */ } this.conn = null; }
        this.relaySid = m.sid;
        this.relayClient = c;
        c.publish(this.topic('g/' + m.sid), JSON.stringify({ t: 'rw', sid: m.sid }), { qos: 1 });
        this.markOpen('relay');
        return;
      }
      if (this.mode !== 'relay' || m.sid !== this.relaySid || c !== this.relayClient) return;
      this.handle(m as NetMsg);
    } else {
      if (m.t === 'rw') {
        if (this.open) return;
        this.relayClient = c;
        this.markOpen('relay');
        return;
      }
      if (m.t === 'busy') { if (!this.open) this.fail('That game already has two players.'); return; }
      if (m.t === 'hi' && !this.open) { this.fail('Your friend has a different version of the game. Both of you should reload the page.'); return; }
      if (this.mode !== 'relay' || c !== this.relayClient) return;
      this.handle(m as NetMsg);
    }
  }

  private bindDirect(c: DataConnection, onFailBeforeOpen?: () => void) {
    this.conn = c;
    c.on('open', () => {
      if (this.conn !== c) return;
      if (this.open) { c.close(); return; } // the relay won the race
      this.markOpen('direct');
    });
    c.on('data', d => { if (this.conn === c && this.mode === 'direct') this.handle(d as NetMsg); });
    const lost = (why: string) => {
      if (this.conn !== c) return;
      if (this.open && this.mode === 'direct') { this.end(why); return; }
      this.conn = null;
      if (this.role === 'host') { if (!this.open) this.onStatus('A player is having trouble connecting directly, trying the relay…'); }
      else onFailBeforeOpen?.();
    };
    c.on('close', () => lost('Your opponent left the game.'));
    c.on('error', () => lost('The connection dropped.'));
    c.on('iceStateChanged', st => { if (st === 'failed') lost('The connection dropped.'); });
  }

  private markOpen(mode: 'direct' | 'relay') {
    if (this.open) return;
    this.open = true;
    this.mode = mode;
    this.lastHeard = performance.now();
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    // drop whatever we no longer need
    if (mode === 'direct') {
      for (const b of this.brokers) { try { b.end(true); } catch { /* ignore */ } }
      this.brokers = [];
    } else {
      for (const b of this.brokers) if (b !== this.relayClient) { try { b.end(true); } catch { /* ignore */ } }
      this.brokers = this.relayClient ? [this.relayClient] : [];
      if (this.conn) { try { this.conn.close(); } catch { /* ignore */ } this.conn = null; }
      if (this.role === 'guest' && this.peer) { try { this.peer.destroy(); } catch { /* ignore */ } this.peer = null; }
    }
    this.send({ t: 'hi', v: PROTOCOL });
    this.pingTimer = window.setInterval(() => {
      this.send({ t: 'pi', ts: performance.now() });
      if (this.mode === 'relay' && performance.now() - this.lastHeard > RELAY_SILENCE) this.end('The connection to your opponent was lost.');
    }, 1000);
    this.onOpen();
  }

  private handle(m: NetMsg) {
    this.lastHeard = performance.now();
    if (m.t === 'pi') { this.send({ t: 'po', ts: m.ts }); return; }
    if (m.t === 'po') { const r = performance.now() - m.ts; this.rtt = this.rtt ? this.rtt * 0.7 + r * 0.3 : r; return; }
    if (m.t === 'hi') { if (m.v !== PROTOCOL) this.fail('Your opponent has a different version of the game. Both of you should reload the page.'); return; }
    if (m.t === 'bye') { this.end('Your opponent left the game.'); return; }
    this.onMsg(m);
  }

  send(m: NetMsg) {
    if (this.mode === 'direct') {
      if (this.conn && this.conn.open) { try { this.conn.send(m); } catch { /* closing */ } }
    } else if (this.mode === 'relay' && this.relayClient) {
      const topic = this.role === 'host' ? this.topic('g/' + this.relaySid) : this.topic('h');
      const body = this.role === 'host' ? m : { ...m, sid: this.sid };
      // game state can be dropped (the next update replaces it); button presses can't
      const qos = m.t === 's' || m.t === 'pi' || m.t === 'po' ? 0 : 1;
      try { this.relayClient.publish(topic, JSON.stringify(body), { qos }); } catch { /* closing */ }
    }
  }

  private fail(text: string) {
    this.onStatus(text, 'error');
    this.end(text, true);
  }

  private end(reason: string, silent = false) {
    if (this.closed) return;
    const wasOpen = this.open;
    this.cleanup();
    if (wasOpen || !silent) this.onClose(reason);
  }

  private cleanup() {
    this.closed = true;
    this.open = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    const c = this.conn, p = this.peer, bs = this.brokers;
    this.conn = null; this.peer = null; this.brokers = []; this.relayClient = null;
    try { c?.close(); } catch { /* ignore */ }
    try { p?.destroy(); } catch { /* ignore */ }
    for (const b of bs) { try { b.end(true); } catch { /* ignore */ } }
  }

  /** leave on purpose: tell the other side first */
  close() {
    if (this.open) this.send({ t: 'bye' });
    const bs = this.brokers;
    // give the goodbye a moment to leave before closing the relay socket
    this.brokers = [];
    this.relayClient = null;
    this.closed = true; this.open = false;
    for (const t of this.timers) clearTimeout(t);
    if (this.pingTimer) clearInterval(this.pingTimer);
    const c = this.conn, p = this.peer;
    this.conn = null; this.peer = null;
    setTimeout(() => {
      try { c?.close(); } catch { /* ignore */ }
      try { p?.destroy(); } catch { /* ignore */ }
      for (const b of bs) { try { b.end(false); } catch { /* ignore */ } }
    }, 300);
  }
}
