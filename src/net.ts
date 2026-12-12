// Online play over WebRTC (PeerJS). The free public PeerJS server is only used
// to introduce the two browsers; game data then flows directly between them.
// The host runs the real match; the guest sends input and draws the host's state.
import Peer from 'peerjs';
import type { DataConnection, PeerOptions } from 'peerjs';
import type { Dir, FxEvent, Sfx, Snapshot } from './game';

export type NetMsg =
  | { t: 's'; s: Snapshot; fx: FxEvent[]; sfx: Sfx[] }
  | { t: 'i'; d: Dir | null }
  | { t: 'b' } | { t: 'x' }
  | { t: 'pi'; ts: number } | { t: 'po'; ts: number }
  | { t: 'hi'; v: number };

const PREFIX = 'blastgrid-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PROTOCOL = 1;

function newCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function cleanCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').slice(0, 4);
}

function peerOptions(): PeerOptions {
  // ?peer=localhost:9000 points at a self-hosted PeerJS server (used for testing)
  const o: PeerOptions = { debug: 0 };
  try {
    const q = new URLSearchParams(location.search).get('peer');
    if (q) {
      const [host, port] = q.split(':');
      Object.assign(o, { host, port: Number(port || 9000), path: '/', secure: false });
    }
  } catch { /* ignore */ }
  return o;
}

const SERVICE_ERR = "Can't reach the free connection service. Check your internet connection. (Online play doesn't work inside the Claude preview page, use the GitHub Pages link.)";

export class Net {
  peer: Peer | null = null;
  conn: DataConnection | null = null;
  code = '';
  rtt = 0;
  open = false;
  private pingTimer: number | null = null;
  private connectTimer: number | null = null;

  onStatus: (text: string, kind?: 'info' | 'error') => void = () => {};
  onOpen: () => void = () => {};
  onMsg: (m: NetMsg) => void = () => {};
  onClose: (reason: string) => void = () => {};

  constructor(public role: 'host' | 'guest') {}

  host(attempt = 0) {
    this.code = newCode();
    this.onStatus('Getting a room code…');
    const peer = new Peer(PREFIX + this.code, peerOptions());
    this.peer = peer;
    peer.on('open', () => this.onStatus('Waiting for your opponent to join…'));
    peer.on('connection', c => {
      if (this.conn) { c.on('open', () => c.close()); return; }
      this.bind(c);
    });
    peer.on('error', err => {
      const type = (err as { type?: string }).type;
      if (type === 'unavailable-id' && attempt < 5) { peer.destroy(); this.host(attempt + 1); return; }
      this.fail(type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed' ? SERVICE_ERR : `Connection error (${type || 'unknown'}).`);
    });
  }

  join(code: string) {
    this.code = cleanCode(code);
    this.onStatus(`Connecting to ${this.code}…`);
    const peer = new Peer(peerOptions());
    this.peer = peer;
    peer.on('open', () => {
      const c = peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
      this.bind(c);
    });
    peer.on('error', err => {
      const type = (err as { type?: string }).type;
      if (type === 'peer-unavailable') this.fail(`No game found with code ${this.code}. Check the code, or ask your friend to host again.`);
      else this.fail(type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed' ? SERVICE_ERR : `Connection error (${type || 'unknown'}).`);
    });
    this.connectTimer = window.setTimeout(() => {
      if (!this.open) this.fail("Couldn't connect. One of your networks may block direct connections (common on office or school Wi-Fi). Try another network.");
    }, 20000);
  }

  private bind(c: DataConnection) {
    this.conn = c;
    c.on('open', () => {
      this.open = true;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.send({ t: 'hi', v: PROTOCOL });
      this.pingTimer = window.setInterval(() => this.send({ t: 'pi', ts: performance.now() }), 1000);
      this.onOpen();
    });
    c.on('data', d => {
      const m = d as NetMsg;
      if (m.t === 'pi') { this.send({ t: 'po', ts: m.ts }); return; }
      if (m.t === 'po') { const r = performance.now() - m.ts; this.rtt = this.rtt ? this.rtt * 0.7 + r * 0.3 : r; return; }
      if (m.t === 'hi' && m.v !== PROTOCOL) { this.fail('Your opponent has a different version of the game. Both of you should reload the page.'); return; }
      this.onMsg(m);
    });
    c.on('close', () => { if (this.open) this.end('Your opponent left the game.'); });
    c.on('error', () => this.fail('The connection dropped.'));
  }

  send(m: NetMsg) {
    if (this.conn && this.conn.open) {
      try { this.conn.send(m); } catch { /* connection closing */ }
    }
  }

  private fail(text: string) {
    this.onStatus(text, 'error');
    this.end(text, true);
  }

  private end(reason: string, silent = false) {
    const wasOpen = this.open;
    this.open = false;
    this.cleanup();
    if (wasOpen || !silent) this.onClose(reason);
  }

  private cleanup() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.pingTimer = this.connectTimer = null;
    const c = this.conn, p = this.peer;
    this.conn = null; this.peer = null;
    try { c?.close(); } catch { /* ignore */ }
    try { p?.destroy(); } catch { /* ignore */ }
  }

  close() { this.open = false; this.cleanup(); }
}
