import { Game } from './game';
import type { Mode, Sfx, FxEvent, Dir, Snapshot } from './game';
import { Renderer, W, H } from './render';
import { Input, WASD, ARROWS, TOUCH_DIRS, padDirs } from './input';
import { SoundSystem } from './audio';
import { Net, cleanCode } from './net';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game();
const renderer = new Renderer(canvas);
const input = new Input();
const sound = new SoundSystem();

type Role = 'local' | 'host' | 'guest';
let role: Role = 'local';
let net: Net | null = null;
let outFx: FxEvent[] = [];
let outSfx: Sfx[] = [];
let sendT = 0;
let lastSentDir: Dir | null = null;
let lastGrid = '';
let gridT = 0;

game.sfx = s => { sound.play(s); if (role === 'host') outSfx.push(s); };

const MENU = ['story', 'battle', 'online'] as const;
let menuIndex = 0;

window.addEventListener('resize', () => renderer.resize());

const $ = (id: string) => document.getElementById(id)!;
const muteBtn = $('btn-mute');
const syncMute = () => { muteBtn.textContent = sound.muted ? 'Sound off' : 'Sound on'; };
syncMute();
muteBtn.addEventListener('click', () => { sound.unlock(); sound.toggleMute(); syncMute(); });

// ---------------- lobby (online) ----------------
const lobby = $('lobby'), lbMain = $('lb-main'), lbWait = $('lb-wait'), lbStatus = $('lb-status');
const lbCode = $('lb-code') as HTMLInputElement;
const netBadge = $('net');
let lobbyOpen = false;

function showLobby(msg = '', kind: 'info' | 'error' = 'info') {
  lobbyOpen = true;
  lobby.hidden = false;
  lbMain.hidden = false; lbWait.hidden = true; $('lb-back').hidden = false;
  setStatus(msg, kind);
}
function hideLobby() { lobbyOpen = false; lobby.hidden = true; }
function setStatus(text: string, kind: 'info' | 'error' = 'info') {
  lbStatus.textContent = text;
  lbStatus.className = kind === 'error' ? 'err' : '';
}

function leaveOnline(msg?: string) {
  net?.close(); net = null;
  role = 'local';
  game.onFx = null;
  netBadge.hidden = true;
  renderer.localIndex = null; renderer.isGuest = false;
  game.players = [game.freshPlayer(0)];
  game.mode = 'story'; game.phase = 'title'; game.phaseT = 0; game.buildStage();
  menuIndex = 2;
  if (msg) showLobby(msg, 'error'); else hideLobby();
}

function startNet(r: 'host' | 'guest', code = '') {
  net?.close();
  const n = new Net(r);
  net = n;
  n.onStatus = (t, k) => setStatus(t, k);
  n.onClose = reason => { if (net === n) leaveOnline(reason); };
  n.onOpen = () => {
    if (net !== n) return;
    hideLobby();
    sound.unlock();
    role = r;
    netBadge.hidden = false;
    renderer.localIndex = r === 'host' ? 0 : 1;
    renderer.isGuest = r === 'guest';
    if (r === 'host') {
      lastGrid = ''; gridT = 0;
      game.onFx = e => outFx.push(e);
      game.newGame('battle');
    } else {
      game.onFx = null;
      game.mode = 'battle';
      game.players = [game.freshPlayer(0), game.freshPlayer(1)];
      game.enemies = []; game.powers = []; game.bombs = []; game.flames = [];
      game.phase = 'intro'; game.phaseT = 0;
      lastSentDir = null;
    }
  };
  n.onMsg = m => {
    if (r === 'host') {
      const G = game.players[1];
      if (!G) return;
      if (m.t === 'i') G.wantDir = m.d;
      else if (m.t === 'b') G.wantBomb = true;
      else if (m.t === 'x') G.wantDetonate = true;
    } else if (m.t === 's') {
      game.applySnapshot(m.s, 1);
      for (const e of m.fx) game.replayFx(e);
      for (const s of m.sfx) sound.play(s);
    }
  };
  if (r === 'host') {
    lbMain.hidden = true; lbWait.hidden = false; $('lb-back').hidden = true;
    n.host();
    const showCode = () => {
      $('lb-code-big').textContent = n.code || '····';
      const link = location.href.split('#')[0] + '#join-' + n.code;
      ($('lb-link') as HTMLInputElement).value = link;
    };
    showCode();
    // the code can change if it was already taken
    const iv = window.setInterval(() => { if (net !== n || n.open) clearInterval(iv); else showCode(); }, 300);
  } else {
    n.join(code);
  }
}

$('lb-host').addEventListener('click', () => { sound.unlock(); startNet('host'); });
$('lb-join').addEventListener('click', () => {
  sound.unlock();
  const c = cleanCode(lbCode.value);
  if (c.length !== 4) { setStatus('Enter the 4-character code your friend sees.', 'error'); return; }
  startNet('guest', c);
});
lbCode.addEventListener('input', () => { lbCode.value = cleanCode(lbCode.value); });
lbCode.addEventListener('keydown', e => { if (e.key === 'Enter') $('lb-join').click(); });
$('lb-back').addEventListener('click', () => { net?.close(); net = null; hideLobby(); });
$('lb-cancel').addEventListener('click', () => { net?.close(); net = null; showLobby(); });
$('lb-copy').addEventListener('click', async () => {
  const v = ($('lb-link') as HTMLInputElement).value;
  try { await navigator.clipboard.writeText(v); $('lb-copy').textContent = 'Copied'; }
  catch { ($('lb-link') as HTMLInputElement).select(); $('lb-copy').textContent = 'Select & copy'; }
  setTimeout(() => { $('lb-copy').textContent = 'Copy link'; }, 1500);
});

// open a join link: …#join-K7Q2 (on load, or pasted into a tab that is already open)
function joinFromHash() {
  const m = /^#join-([A-Za-z0-9]{4})$/.exec(location.hash);
  if (!m || role !== 'local' || (net && net.role === 'host')) return;
  menuIndex = 2; showLobby(); lbCode.value = cleanCode(m[1]); setTimeout(() => $('lb-join').click(), 50);
}
joinFromHash();
window.addEventListener('hashchange', joinFromHash);

// ---------------- phones: prefer landscape ----------------
// Browsers can't force rotation (iPhone never; Android only in fullscreen), and iPhone
// home-screen apps or rotation lock can keep the screen upright. So when the phone is
// held upright we offer to turn the game 90° ourselves ("rot"), which always works.
{
  const root = document.documentElement;
  const rot = $('rotate'), rotFull = $('rot-full') as HTMLButtonElement;
  const coarse = matchMedia('(pointer: coarse)');
  const portrait = matchMedia('(orientation: portrait)');
  let portraitOk = false, turned = false;
  try { portraitOk = sessionStorage.getItem('blastgrid.portrait') === '1'; } catch { /* ignore */ }
  try { turned = localStorage.getItem('blastgrid.turned') === '1'; } catch { /* ignore */ }
  const orient = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  const canLock = () => !!('requestFullscreen' in root && orient && typeof orient.lock === 'function');
  const apply = () => {
    const touch = coarse.matches;
    const upright = portrait.matches;
    const phone = Math.min(innerWidth, innerHeight) < 700;
    const doTurn = touch && upright && turned;
    root.classList.toggle('rot', doTurn);
    root.classList.toggle('land', touch && (!upright || doTurn));
    rot.classList.toggle('show', touch && upright && phone && !portraitOk && !turned);
    rotFull.hidden = !canLock();
  };
  const relayout = () => { apply(); renderer.resize(); setTimeout(() => renderer.resize(), 250); setTimeout(() => renderer.resize(), 700); };
  const setTurned = (v: boolean) => {
    turned = v;
    try { localStorage.setItem('blastgrid.turned', v ? '1' : '0'); } catch { /* ignore */ }
    relayout();
  };
  portrait.addEventListener('change', relayout);
  window.addEventListener('orientationchange', relayout);
  window.addEventListener('resize', relayout);
  $('rot-turn').addEventListener('click', () => { sound.unlock(); setTurned(true); });
  $('btn-upright').addEventListener('click', () => {
    setTurned(false);
    portraitOk = true;
    try { sessionStorage.setItem('blastgrid.portrait', '1'); } catch { /* ignore */ }
    relayout();
  });
  rotFull.addEventListener('click', async () => {
    sound.unlock();
    try {
      await root.requestFullscreen({ navigationUI: 'hide' });
      await orient.lock!('landscape');
    } catch {
      rotFull.hidden = true;
    }
    relayout();
  });
  $('rot-skip').addEventListener('click', () => {
    portraitOk = true;
    try { sessionStorage.setItem('blastgrid.portrait', '1'); } catch { /* ignore */ }
    relayout();
  });
  apply();
  renderer.resize();
}

// ---------------- menus ----------------
canvas.addEventListener('pointerdown', e => {
  if (lobbyOpen) return;
  // offsetX/Y are in the canvas's own coordinates, even when the game is turned sideways
  const x = (e.offsetX / canvas.clientWidth) * W, y = (e.offsetY / canvas.clientHeight) * H;
  if (game.phase === 'title') {
    const i = renderer.menuHit(x, y);
    if (i !== null) { menuIndex = i; input.tap('MenuSelect'); }
  } else if (ended()) input.tap('MenuSelect');
});

const ended = () => (game.phase === 'gameover' || game.phase === 'won' || game.phase === 'matchEnd') && game.phaseT > 1;
const SELECT = ['Enter', 'Space', 'NumpadEnter', 'MenuSelect', 'Pad0A', 'Pad0Start', 'Pad1A', 'Pad1Start', 'TouchBomb'];

function choose(i: number) {
  menuIndex = i;
  const m = MENU[i];
  if (m === 'online') { showLobby(); return; }
  game.newGame(m as Mode);
}

function handleMenus(): boolean {
  if (lobbyOpen) { if (input.hit('Escape')) { net?.close(); net = null; hideLobby(); } return true; }
  if (role !== 'local') {
    if (input.hit('Escape')) { leaveOnline(); return true; }
    if (role === 'host' && ended() && input.hit(...SELECT)) { game.newGame('battle'); return true; }
    return game.phase === 'matchEnd';
  }
  if (game.phase === 'title') {
    if (input.hit('ArrowUp', 'KeyW', 'Pad0Up', 'Pad1Up', 'ArrowLeft', 'KeyA')) menuIndex = (menuIndex + MENU.length - 1) % MENU.length;
    if (input.hit('ArrowDown', 'KeyS', 'Pad0Down', 'Pad1Down', 'ArrowRight', 'KeyD')) menuIndex = (menuIndex + 1) % MENU.length;
    if (input.hit('Digit1', 'Numpad1')) choose(0);
    else if (input.hit('Digit2', 'Numpad2')) choose(1);
    else if (input.hit('Digit3', 'Numpad3')) choose(2);
    else if (input.hit(...SELECT)) choose(menuIndex);
    return true;
  }
  if (ended()) {
    if (input.hit(...SELECT, 'Escape')) { game.phase = 'title'; game.phaseT = 0; }
    return true;
  }
  return false;
}

// controls for one player using any keyboard keys, touch or the first pad
function soloControls() {
  return {
    dir: input.dir(ARROWS, WASD, TOUCH_DIRS, padDirs(0), padDirs(1)),
    bomb: input.hit('Space', 'KeyZ', 'KeyJ', 'KeyF', 'Enter', 'TouchBomb', 'Pad0A', 'Pad1A'),
    det: input.hit('KeyX', 'KeyK', 'KeyG', 'ShiftLeft', 'ShiftRight', 'TouchDet', 'Pad0B', 'Pad1B', 'Pad0X'),
  };
}

function applyControls() {
  if (role === 'host') {
    const P = game.players[0], c = soloControls();
    P.wantDir = c.dir; if (c.bomb) P.wantBomb = true; if (c.det) P.wantDetonate = true;
    return;
  }
  if (role === 'guest') {
    const P = game.players[1], c = soloControls();
    if (!P) return;
    P.wantDir = c.dir;
    if (c.dir !== lastSentDir) { net?.send({ t: 'i', d: c.dir }); lastSentDir = c.dir; }
    if (c.bomb) net?.send({ t: 'b' });
    if (c.det) net?.send({ t: 'x' });
    return;
  }
  if (game.mode === 'story') {
    const P = game.players[0], c = soloControls();
    P.wantDir = c.dir; if (c.bomb) P.wantBomb = true; if (c.det) P.wantDetonate = true;
  } else {
    const [A, B] = game.players;
    A.wantDir = input.dir(WASD, padDirs(0));
    if (input.hit('Space', 'KeyF', 'Pad0A')) A.wantBomb = true;
    if (input.hit('KeyG', 'KeyQ', 'ShiftLeft', 'Pad0B', 'Pad0X')) A.wantDetonate = true;
    B.wantDir = input.dir(ARROWS, padDirs(1));
    if (input.hit('Enter', 'Slash', 'Numpad0', 'NumpadEnter', 'Pad1A')) B.wantBomb = true;
    if (input.hit('Period', 'ShiftRight', 'NumpadDecimal', 'Pad1B', 'Pad1X')) B.wantDetonate = true;
  }
}

// guest: move our own robot immediately, then ease toward where the host says it is
function guestPredict(dt: number) {
  const k = (rate: number) => 1 - Math.exp(-dt * rate);
  game.players.forEach((P, i) => {
    if (P.netX === undefined || P.netY === undefined) return;
    const ex = P.netX - P.x, ey = P.netY - P.y, err = Math.hypot(ex, ey);
    if (i === 1 && game.phase === 'play' && P.alive) {
      P.moving = false;
      if (P.wantDir !== null) {
        P.dir = P.wantDir;
        const bx = P.x, by = P.y;
        game.movePlayer(P, P.wantDir, P.speed * dt);
        P.moving = Math.abs(P.x - bx) + Math.abs(P.y - by) > 1e-6;
        if (P.moving) P.walk += dt * P.speed * 2.2;
      }
      if (err > 1.2) { P.x = P.netX; P.y = P.netY; }
      else if (!P.moving) { P.x += ex * k(10); P.y += ey * k(10); }
      else {
        // the host's copy lags behind by the connection delay; only correct real drift
        const slack = 0.35 + P.speed * ((net?.rtt || 100) / 1000) * 0.6;
        if (err > slack) { P.x += ex * k(6); P.y += ey * k(6); }
      }
    } else {
      if (err > 2) { P.x = P.netX; P.y = P.netY; }
      else { P.x += ex * k(18); P.y += ey * k(18); }
    }
  });
}

const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
let prevPhase = game.phase;
let badgeT = 0;

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  input.pollPads();
  if (input.any) sound.unlock();
  if (input.hit('KeyM')) { sound.toggleMute(); syncMute(); }

  const inMenu = handleMenus();
  if (!inMenu) {
    if (role === 'local' && input.hit('KeyP', 'Escape', 'Pad0Start', 'Pad1Start') && game.phase === 'play') game.paused = !game.paused;
    applyControls();
  }
  input.endFrame();

  if (role === 'guest') {
    game.updateFx(dt);
    guestPredict(dt);
  } else {
    acc += dt;
    while (acc >= STEP) { game.update(STEP); acc -= STEP; }
  }

  if (role === 'host' && net) {
    sendT -= dt;
    if (sendT <= 0) {
      sendT = net.mode === 'relay' ? 1 / 15 : 1 / 25;
      const snap: Snapshot = game.snapshot();
      gridT -= 1;
      if (snap.g === lastGrid && gridT > 0) delete snap.g; else { lastGrid = snap.g!; gridT = 15; }
      net.send({ t: 's', s: snap, fx: outFx, sfx: outSfx });
      outFx = []; outSfx = [];
    }
  }
  if (net && role !== 'local') {
    badgeT -= dt;
    if (badgeT <= 0) { badgeT = 0.5; netBadge.textContent = `Online ${net.code} • ${net.mode === 'relay' ? 'relay' : 'direct'} • ${Math.round(net.rtt)} ms`; }
  }

  if (game.phase !== prevPhase) {
    if (game.phase === 'play' && prevPhase === 'intro') { sound.stopMusic(); sound.startMusic(); }
    if (['dying', 'clear', 'gameover', 'won', 'roundEnd', 'matchEnd', 'title'].includes(game.phase)) sound.stopMusic();
    prevPhase = game.phase;
  }

  renderer.menuIndex = menuIndex;
  renderer.padsConnected = input.padsConnected;
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

(window as unknown as { __game: Game }).__game = game;
