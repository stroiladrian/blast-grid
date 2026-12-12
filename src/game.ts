// Blast Grid — core game logic (no rendering, no audio).
// Story mode: classic 1983-style rules (grid arena, timed bombs with cross-shaped
// blasts, chain reactions, destructible blocks, an exit hidden under one block,
// enemies that must all be cleared first).
// Battle mode: two players on one machine, last one standing wins the round.

export const COLS = 17;
export const ROWS = 13;
export const STAGE_TIME = 200;
export const BATTLE_TIME = 90;
export const WINS_NEEDED = 3;

export const enum T { Floor = 0, Wall = 1, Soft = 2 }
export type Dir = 0 | 1 | 2 | 3; // up, right, down, left
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];

export type Mode = 'story' | 'battle';

export type PowerKind =
  | 'bomb' | 'flame' | 'speed' | 'kick' | 'remote'
  | 'wallpass' | 'bombpass' | 'flameproof' | 'life';

export type EnemyKind = 'drip' | 'moth' | 'hound' | 'wisp' | 'spark';

export type Sfx =
  | 'place' | 'explode' | 'pickup' | 'enemyDie' | 'death' | 'kick'
  | 'clear' | 'doorOpen' | 'start' | 'hurry' | 'penalty' | 'gameover' | 'crush';

export interface Bomb {
  x: number; y: number;          // tile the bomb occupies
  px: number; py: number;        // drawn position (slides when kicked)
  vx: number; vy: number;        // slide direction (0 when still)
  t: number; range: number; owner: number;
  inside: Set<number>;           // players still standing on it after placing
  remote: boolean; order: number;
}
export type FlameShape = 'c' | 'h' | 'v' | 'u' | 'r' | 'd' | 'l';
export interface Flame { x: number; y: number; t: number; shape: FlameShape; chain: number }
export interface Crumble { x: number; y: number; t: number }
export interface Enemy {
  kind: EnemyKind; x: number; y: number;
  fx: number; fy: number; tx: number; ty: number;
  dir: Dir; speed: number; pts: number;
  wallPass: boolean; smart: boolean; turn: number;
  dying: number; invuln: number; anim: number;
}
export interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; kind: 'spark' | 'smoke' | 'debris' }
export interface Popup { x: number; y: number; text: string; t: number }

export interface Player {
  id: number;
  x: number; y: number; dir: Dir; moving: boolean; walk: number;
  speed: number; bombs: number; range: number;
  kick: boolean; remote: boolean; wallPass: boolean; bombPass: boolean; flameProof: boolean;
  dying: number; invuln: number; alive: boolean; wins: number;
  // input, set by main each frame
  wantDir: Dir | null; wantBomb: boolean; wantDetonate: boolean;
  netX?: number; netY?: number; // last position received from the host (online guest)
}

export type FxEvent =
  | { k: 'b'; x: number; y: number; c: string; n: number }
  | { k: 'd'; x: number; y: number }
  | { k: 'p'; x: number; y: number; s: string };

export type Phase = 'title' | 'intro' | 'play' | 'dying' | 'clear' | 'gameover' | 'won' | 'roundEnd' | 'matchEnd';

export const ENEMY_DEF: Record<EnemyKind, { speed: number; pts: number; wallPass: boolean; smart: boolean; turn: number }> = {
  drip:  { speed: 1.5, pts: 100,  wallPass: false, smart: false, turn: 0.15 },
  moth:  { speed: 2.2, pts: 200,  wallPass: false, smart: false, turn: 0.45 },
  hound: { speed: 2.6, pts: 400,  wallPass: false, smart: true,  turn: 0.25 },
  wisp:  { speed: 1.4, pts: 1000, wallPass: true,  smart: true,  turn: 0.3 },
  spark: { speed: 3.6, pts: 2000, wallPass: true,  smart: true,  turn: 0.2 },
};

// one "special" per story stage, on top of the regular bomb/flame drops
const POWER_CYCLE: PowerKind[] = [
  'flame', 'bomb', 'kick', 'speed', 'flame', 'remote', 'bomb', 'wallpass',
  'kick', 'bombpass', 'bomb', 'flameproof', 'speed', 'flame', 'life',
];

export const LAST_STAGE = 30;
const KICK_SPEED = 9;

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Game {
  mode: Mode = 'story';
  phase: Phase = 'title';
  phaseT = 0;
  paused = false;

  stage = 1;
  round = 1;
  roundWinner: number | null = null; // player id, or -1 for a draw
  score = 0;
  hiScore = 0;
  lives = 3;
  time = STAGE_TIME;
  hurryDone = false;

  grid: T[][] = [];
  crumbling: Crumble[] = [];
  door = { x: -5, y: -5 };
  powers: { x: number; y: number; kind: PowerKind }[] = [];
  doorOpenAnnounced = false;
  doorPenaltyCd = 0;

  // battle sudden death: tiles turn to walls in a spiral
  shrinkOrder: { x: number; y: number }[] = [];
  shrinkT = 0;
  endGrace = 0;

  players: Player[] = [];
  bombs: Bomb[] = [];
  flames: Flame[] = [];
  enemies: Enemy[] = [];
  particles: Particle[] = [];
  popups: Popup[] = [];
  shake = 0;

  bombOrder = 0;
  chainId = 0;
  chainKills = new Map<number, number>();

  rand = Math.random;
  sfx: (s: Sfx) => void = () => {};
  onFx: ((e: FxEvent) => void) | null = null; // host records effects for the guest

  constructor() {
    try { this.hiScore = Number(localStorage.getItem('blastgrid.hi') || 0); } catch { /* storage unavailable */ }
    this.players = [this.freshPlayer(0)];
    this.buildStage();
  }

  get player(): Player { return this.players[0]; }

  freshPlayer(id: number): Player {
    return {
      id, x: 1, y: 1, dir: 2, moving: false, walk: 0,
      speed: 3.4, bombs: 1, range: 1,
      kick: false, remote: false, wallPass: false, bombPass: false, flameProof: false,
      dying: 0, invuln: 0, alive: true, wins: 0,
      wantDir: null, wantBomb: false, wantDetonate: false,
    };
  }

  // ---------- flow ----------
  newGame(mode: Mode = 'story') {
    this.mode = mode;
    this.paused = false;
    if (mode === 'story') {
      this.stage = 1; this.score = 0; this.lives = 3;
      this.players = [this.freshPlayer(0)];
    } else {
      this.round = 1;
      this.players = [this.freshPlayer(0), this.freshPlayer(1)];
    }
    this.startStage();
  }

  startStage() {
    if (this.mode === 'battle') this.buildBattle(); else this.buildStage();
    this.phase = 'intro'; this.phaseT = 0;
    this.sfx('start');
  }

  private baseGrid(): T[][] {
    const g: T[][] = [];
    for (let y = 0; y < ROWS; y++) {
      const row: T[] = [];
      for (let x = 0; x < COLS; x++) {
        if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1 || (x % 2 === 0 && y % 2 === 0)) row.push(T.Wall);
        else row.push(T.Floor);
      }
      g.push(row);
    }
    return g;
  }

  private resetCommon() {
    this.bombs = []; this.flames = []; this.crumbling = [];
    this.particles = []; this.popups = [];
    this.enemies = [];
    this.hurryDone = false;
    this.doorOpenAnnounced = false; this.doorPenaltyCd = 0;
    this.chainKills.clear();
    this.shrinkOrder = []; this.shrinkT = 0;
    this.roundWinner = null;
    this.endGrace = 0;
  }

  private hidePowers(softs: { x: number; y: number }[], drops: PowerKind[]) {
    const r = this.rand;
    this.powers = [];
    for (const kind of drops) {
      if (!softs.length) break;
      const p = softs.splice(Math.floor(r() * softs.length), 1)[0];
      this.powers.push({ x: p.x, y: p.y, kind });
    }
  }

  buildStage() {
    const s = this.stage;
    this.rand = mulberry32(s * 7919 + 13);
    const r = this.rand;
    const g = this.baseGrid();
    const density = Math.min(0.32 + s * 0.008, 0.48);
    const softs: { x: number; y: number }[] = [];
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
      if (g[y][x] !== T.Floor) continue;
      if (x + y <= 3) continue; // safe start corner
      if (r() < density) { g[y][x] = T.Soft; softs.push({ x, y }); }
    }
    this.grid = g;
    this.resetCommon();
    this.time = STAGE_TIME;
    // exit under a soft block (far-ish from the start)
    const far = softs.filter(p => p.x + p.y > 8);
    const doorPick = (far.length ? far : softs)[Math.floor(r() * (far.length || softs.length))];
    this.door = { ...doorPick };
    const rest = softs.filter(p => p.x !== doorPick.x || p.y !== doorPick.y);
    // several blocks hide power-ups: the stage's special one plus extra bombs/flames
    const drops: PowerKind[] = [POWER_CYCLE[(s - 1) % POWER_CYCLE.length], 'bomb', 'bomb', 'flame', 'flame'];
    if (s >= 3) drops.push('flame');
    if (s % 2 === 0) drops.push('bomb');
    if (s % 3 === 0) drops.push('speed');
    this.hidePowers(rest, drops);

    // enemies
    const kinds = this.enemyMix(s);
    const free: { x: number; y: number }[] = [];
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++)
      if (g[y][x] === T.Floor && x + y >= 7) free.push({ x, y });
    for (const k of kinds) {
      if (!free.length) break;
      const i = Math.floor(r() * free.length);
      const p = free.splice(i, 1)[0];
      this.enemies.push(this.makeEnemy(k, p.x, p.y, 0));
    }
    const P = this.players[0];
    if (P) this.placePlayer(P, 1, 1, 2);
    this.rand = Math.random;
  }

  buildBattle() {
    this.rand = Math.random;
    const r = this.rand;
    const g = this.baseGrid();
    const starts = [{ x: 1, y: 1 }, { x: COLS - 2, y: ROWS - 2 }];
    const nearStart = (x: number, y: number) => starts.some(s => Math.abs(s.x - x) + Math.abs(s.y - y) <= 2);
    const softs: { x: number; y: number }[] = [];
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
      if (g[y][x] !== T.Floor || nearStart(x, y)) continue;
      if (r() < 0.62) { g[y][x] = T.Soft; softs.push({ x, y }); }
    }
    this.grid = g;
    this.resetCommon();
    this.door = { x: -5, y: -5 };
    this.time = BATTLE_TIME;
    this.hidePowers(softs, ['bomb', 'bomb', 'bomb', 'bomb', 'flame', 'flame', 'flame', 'flame', 'speed', 'speed', 'kick', 'kick', 'remote']);
    // round start: everyone back to basics
    this.players.forEach((P, i) => {
      const wins = P.wins;
      Object.assign(P, this.freshPlayer(P.id), { wins });
      this.placePlayer(P, starts[i].x, starts[i].y, i === 0 ? 2 : 0);
    });
    this.shrinkOrder = this.spiral();
  }

  private placePlayer(P: Player, x: number, y: number, dir: Dir) {
    P.x = x; P.y = y; P.dir = dir; P.dying = 0; P.invuln = 0; P.moving = false; P.alive = true;
  }

  private spiral(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    let x0 = 1, y0 = 1, x1 = COLS - 2, y1 = ROWS - 2;
    while (x0 <= x1 && y0 <= y1) {
      for (let x = x0; x <= x1; x++) out.push({ x, y: y0 });
      for (let y = y0 + 1; y <= y1; y++) out.push({ x: x1, y });
      if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push({ x, y: y1 });
      if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push({ x: x0, y });
      x0++; y0++; x1--; y1--;
    }
    return out.filter(p => !(p.x % 2 === 0 && p.y % 2 === 0));
  }

  enemyMix(s: number): EnemyKind[] {
    const count = Math.min(3 + Math.floor((s + 1) / 2), 10);
    const pool: EnemyKind[] = ['drip'];
    if (s >= 2) pool.push('moth');
    if (s >= 4) pool.push('hound');
    if (s >= 7) pool.push('wisp');
    if (s >= 12) pool.push('hound', 'wisp');
    if (s >= 20) pool.push('spark');
    const out: EnemyKind[] = [];
    const r = this.rand;
    for (let i = 0; i < count; i++) {
      const idx = Math.min(pool.length - 1, Math.floor(Math.pow(r(), 0.7) * pool.length));
      out.push(pool[idx]);
    }
    return out;
  }

  makeEnemy(kind: EnemyKind, x: number, y: number, invuln: number): Enemy {
    const d = ENEMY_DEF[kind];
    return {
      kind, x, y, fx: x, fy: y, tx: x, ty: y,
      dir: Math.floor(this.rand() * 4) as Dir,
      speed: d.speed + Math.min(this.stage * 0.02, 0.4), pts: d.pts,
      wallPass: d.wallPass, smart: d.smart, turn: d.turn,
      dying: 0, invuln, anim: this.rand() * 10,
    };
  }

  // ---------- queries ----------
  inside(x: number, y: number) { return x >= 0 && y >= 0 && x < COLS && y < ROWS; }
  tile(x: number, y: number): T { return this.inside(x, y) ? this.grid[y][x] : T.Wall; }
  bombAt(x: number, y: number) { return this.bombs.find(b => b.x === x && b.y === y); }
  isCrumbling(x: number, y: number) { return this.crumbling.some(c => c.x === x && c.y === y); }
  doorRevealed() { return this.mode === 'story' && this.tile(this.door.x, this.door.y) === T.Floor; }
  powerAt(x: number, y: number) { return this.powers.find(p => p.x === x && p.y === y && this.tile(x, y) === T.Floor); }
  aliveEnemies() { return this.enemies.filter(e => e.dying === 0).length; }
  flameAt(x: number, y: number) { return this.flames.find(f => f.x === x && f.y === y && f.t > 0.08); }
  livePlayers() { return this.players.filter(p => p.alive); }

  playerCan(P: Player, x: number, y: number): boolean {
    const t = this.tile(x, y);
    if (t === T.Wall) return false;
    if (t === T.Soft && (!P.wallPass || this.isCrumbling(x, y))) return false;
    const b = this.bombAt(x, y);
    if (b && !b.inside.has(P.id) && !P.bombPass) return false;
    return true;
  }

  enemyCan(e: Enemy, x: number, y: number): boolean {
    const t = this.tile(x, y);
    if (t === T.Wall) return false;
    if (t === T.Soft && !e.wallPass) return false;
    if (this.bombAt(x, y)) return false;
    return true;
  }

  // can a sliding bomb enter this tile?
  bombCan(x: number, y: number): boolean {
    if (this.tile(x, y) !== T.Floor) return false;
    if (this.bombAt(x, y)) return false;
    if (this.players.some(p => p.alive && Math.round(p.x) === x && Math.round(p.y) === y)) return false;
    if (this.enemies.some(e => e.dying === 0 && Math.round(e.x) === x && Math.round(e.y) === y)) return false;
    return true;
  }

  // ---------- update ----------
  update(dt: number) {
    this.phaseT += dt;
    this.updateFx(dt);
    switch (this.phase) {
      case 'title': case 'gameover': case 'won': case 'matchEnd': return;
      case 'intro':
        if (this.phaseT > 2.0) { this.phase = 'play'; this.phaseT = 0; }
        return;
      case 'clear':
        if (this.phaseT > 3.0) {
          if (this.stage >= LAST_STAGE) { this.phase = 'won'; this.phaseT = 0; this.saveHi(); }
          else { this.stage++; this.startStage(); }
        }
        return;
      case 'roundEnd':
        this.updateWorld(dt);
        if (this.phaseT > 3.0) {
          if (this.players.some(p => p.wins >= WINS_NEEDED)) { this.phase = 'matchEnd'; this.phaseT = 0; this.sfx('clear'); }
          else { this.round++; this.startStage(); }
        }
        return;
      case 'dying':
        this.updateWorld(dt);
        if (this.phaseT > 2.2) {
          this.lives--;
          if (this.lives < 0) { this.lives = 0; this.phase = 'gameover'; this.phaseT = 0; this.saveHi(); this.sfx('gameover'); }
          else {
            const P = this.player; // lose special powers, keep basic upgrades
            P.remote = false; P.wallPass = false; P.bombPass = false; P.flameProof = false; P.kick = false;
            this.startStage();
          }
        }
        return;
      case 'play':
        if (this.paused) return;
        this.updateWorld(dt);
        return;
    }
  }

  saveHi() {
    if (this.score > this.hiScore) {
      this.hiScore = this.score;
      try { localStorage.setItem('blastgrid.hi', String(this.hiScore)); } catch { /* ignore */ }
    }
  }

  updateWorld(dt: number) {
    const playing = this.phase === 'play';
    // timer
    if (playing) {
      this.time = Math.max(0, this.time - dt);
      if (this.time <= 0 && !this.hurryDone) {
        this.hurryDone = true;
        this.sfx('hurry');
        if (this.mode === 'story') this.spawnSwarm('spark', 6);
      }
      if (this.mode === 'battle' && this.hurryDone) this.updateShrink(dt);
    }
    if (this.doorPenaltyCd > 0) this.doorPenaltyCd -= dt;

    for (const P of this.players) {
      if (P.dying > 0) P.dying += dt;
      if (playing || this.phase === 'roundEnd') if (P.alive) this.updatePlayer(P, dt);
    }

    this.updateBombs(dt);

    for (const f of this.flames) f.t -= dt;
    this.flames = this.flames.filter(f => f.t > 0);

    for (const c of this.crumbling) {
      c.t -= dt;
      if (c.t <= 0) {
        this.grid[c.y][c.x] = T.Floor;
        if (c.x === this.door.x && c.y === this.door.y) this.burst(c.x, c.y, '#7dd3fc', 14);
      }
    }
    this.crumbling = this.crumbling.filter(c => c.t > 0);

    for (const e of this.enemies) this.updateEnemy(e, dt);
    this.enemies = this.enemies.filter(e => e.dying < 0.9);

    if (this.mode === 'story' && !this.doorOpenAnnounced && this.enemies.length === 0) {
      this.doorOpenAnnounced = true;
      this.sfx('doorOpen');
    }

    if (playing || this.phase === 'roundEnd') for (const P of this.players) if (P.alive) this.checkPlayer(P);

    if (this.mode === 'battle' && playing) {
      const alive = this.livePlayers();
      if (alive.length <= 1) this.endGrace += dt;
      // short grace period so near-simultaneous deaths end in a draw
      if (alive.length <= 1 && this.endGrace > 0.6) {
        this.phase = 'roundEnd'; this.phaseT = 0;
        this.roundWinner = alive.length === 1 ? alive[0].id : -1;
        if (alive.length === 1) { alive[0].wins++; alive[0].invuln = 99; }
      }
    }
  }

  updateShrink(dt: number) {
    this.shrinkT -= dt;
    while (this.shrinkT <= 0 && this.shrinkOrder.length) {
      this.shrinkT += 0.28;
      const p = this.shrinkOrder.shift()!;
      if (this.grid[p.y][p.x] === T.Wall) continue;
      this.grid[p.y][p.x] = T.Wall;
      this.crumbling = this.crumbling.filter(c => c.x !== p.x || c.y !== p.y);
      this.bombs = this.bombs.filter(b => b.x !== p.x || b.y !== p.y);
      this.powers = this.powers.filter(q => q.x !== p.x || q.y !== p.y);
      this.shake = Math.min(this.shake + 0.15, 0.5);
      this.sfx('crush');
      for (const P of this.players) {
        if (P.alive && Math.round(P.x) === p.x && Math.round(P.y) === p.y) this.killPlayer(P);
      }
      break;
    }
  }

  updatePlayer(P: Player, dt: number) {
    if (P.invuln > 0 && P.invuln < 50) P.invuln -= dt;
    P.moving = false;
    if (this.phase !== 'play') { P.wantBomb = false; P.wantDetonate = false; return; }
    if (P.wantDir !== null) {
      P.dir = P.wantDir;
      const bx = P.x, by = P.y;
      this.movePlayer(P, P.wantDir, P.speed * dt);
      P.moving = Math.abs(P.x - bx) + Math.abs(P.y - by) > 1e-6;
      if (P.moving) P.walk += dt * P.speed * 2.2;
    }
    if (P.wantBomb) { P.wantBomb = false; this.placeBomb(P); }
    if (P.wantDetonate) {
      P.wantDetonate = false;
      if (P.remote) {
        const rb = this.bombs.filter(b => b.remote && b.owner === P.id).sort((a, b) => a.order - b.order)[0];
        if (rb) this.explode(rb, ++this.chainId);
      }
    }
  }

  movePlayer(P: Player, dir: Dir, dist: number) {
    const dx = DX[dir], dy = DY[dir];
    const horiz = dx !== 0;
    let along = horiz ? P.x : P.y;
    let cross = horiz ? P.y : P.x;
    const cAlong = Math.round(along), cCross = Math.round(cross);
    const step = horiz ? dx : dy;
    const can = (a: number, c: number) => horiz ? this.playerCan(P, a, c) : this.playerCan(P, c, a);

    const off = cross - cCross;
    if (Math.abs(off) > 0.001) {
      // corner assist: slide toward the lane if the way ahead in that lane is open
      const aheadOpen = can(cAlong + step, cCross) || (step > 0 ? along < cAlong - 0.001 : along > cAlong + 0.001);
      if (!aheadOpen) return;
      const s = Math.min(Math.abs(off), dist);
      cross -= Math.sign(off) * s; dist -= s;
      if (Math.abs(cross - cCross) < 0.001) cross = cCross;
    }
    if (dist > 0 && Math.abs(cross - cCross) < 0.001) {
      let n = along + step * dist;
      if (!can(cAlong + step, cCross)) {
        n = step > 0 ? Math.min(n, cAlong) : Math.max(n, cAlong);
        // kick: walking into a still bomb sends it sliding
        if (P.kick && Math.abs(n - cAlong) < 0.02) {
          const bx = horiz ? cAlong + step : cCross, by = horiz ? cCross : cAlong + step;
          const b = this.bombAt(bx, by);
          if (b && b.vx === 0 && b.vy === 0 && this.bombCan(bx + dx, by + dy)) {
            b.vx = dx; b.vy = dy;
            this.sfx('kick');
          }
        }
      }
      along = n;
    }
    if (horiz) { P.x = along; P.y = cross; } else { P.y = along; P.x = cross; }
  }

  placeBomb(P: Player) {
    const x = Math.round(P.x), y = Math.round(P.y);
    if (this.bombs.filter(b => b.owner === P.id).length >= P.bombs) return;
    if (this.bombAt(x, y)) return;
    if (this.tile(x, y) !== T.Floor) return;
    const inside = new Set<number>();
    for (const Q of this.players) if (Q.alive && Math.abs(Q.x - x) < 0.95 && Math.abs(Q.y - y) < 0.95) inside.add(Q.id);
    this.bombs.push({ x, y, px: x, py: y, vx: 0, vy: 0, t: P.remote ? 0 : 2.4, range: P.range, owner: P.id, inside, remote: P.remote, order: ++this.bombOrder });
    this.sfx('place');
  }

  updateBombs(dt: number) {
    for (const b of [...this.bombs]) {
      if (!this.bombs.includes(b)) continue;
      for (const id of b.inside) {
        const Q = this.players.find(p => p.id === id);
        if (!Q || Math.abs(Q.x - b.px) >= 0.95 || Math.abs(Q.y - b.py) >= 0.95) b.inside.delete(id);
      }
      if (b.vx !== 0 || b.vy !== 0) this.slideBomb(b, dt);
      if (!b.remote) {
        b.t -= dt;
        if (b.t <= 0) this.explode(b, ++this.chainId);
      } else b.t += dt; // blink timer only
    }
  }

  slideBomb(b: Bomb, dt: number) {
    let dist = KICK_SPEED * dt;
    while (dist > 0) {
      const tx = b.x + b.vx, ty = b.y + b.vy;
      // progress from the current tile toward the next one
      const prog = Math.abs(b.px - b.x) + Math.abs(b.py - b.y);
      if (prog < 1e-6 && !this.bombCan(tx, ty)) { b.vx = 0; b.vy = 0; b.px = b.x; b.py = b.y; return; }
      const s = Math.min(dist, 1 - prog);
      b.px += b.vx * s; b.py += b.vy * s; dist -= s;
      if (Math.abs(b.px - b.x) + Math.abs(b.py - b.y) >= 1 - 1e-6) {
        b.x = tx; b.y = ty; b.px = tx; b.py = ty;
      }
      // stop on a flame: it detonates the bomb
      if (this.flameAt(Math.round(b.px), Math.round(b.py))) { b.t = 0; b.remote = false; return; }
    }
  }

  explode(b: Bomb, chain: number) {
    const i = this.bombs.indexOf(b);
    if (i < 0) return;
    this.bombs.splice(i, 1);
    // a bomb caught mid-slide explodes on the tile it is mostly over
    b.x = Math.round(b.px); b.y = Math.round(b.py);
    this.sfx('explode');
    this.shake = Math.min(this.shake + 0.35, 0.9);
    const LIFE = 0.55;
    this.addFlame(b.x, b.y, 'c', LIFE, chain);
    this.burst(b.x, b.y, '#ffd166', 18);
    const chained: Bomb[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      for (let k = 1; k <= b.range; k++) {
        const x = b.x + DX[d] * k, y = b.y + DY[d] * k;
        const t = this.tile(x, y);
        if (t === T.Wall) break;
        if (t === T.Soft) {
          if (!this.isCrumbling(x, y)) {
            this.crumbling.push({ x, y, t: 0.5 });
            this.debris(x, y);
          }
          break;
        }
        const other = this.bombAt(x, y);
        if (other) { chained.push(other); break; }
        const end = k === b.range;
        const shape: FlameShape = end ? (['u', 'r', 'd', 'l'] as const)[d] : (d % 2 === 0 ? 'v' : 'h');
        this.addFlame(x, y, shape, LIFE, chain);
        if (this.mode === 'story' && x === this.door.x && y === this.door.y && this.doorRevealed() && this.doorPenaltyCd <= 0) {
          this.doorPenaltyCd = 1.5;
          this.sfx('penalty');
          this.spawnAt(this.penaltyKind(), x, y, 4);
          break;
        }
        const hit = this.powerAt(x, y);
        if (hit) {
          this.burst(x, y, '#c4b5fd', 12);
          this.popup(x, y, 'LOST');
          this.powers.splice(this.powers.indexOf(hit), 1);
        }
      }
    }
    for (const o of chained) this.explode(o, chain);
  }

  addFlame(x: number, y: number, shape: FlameShape, t: number, chain: number) {
    const ex = this.flames.find(f => f.x === x && f.y === y);
    if (ex) { ex.t = Math.max(ex.t, t); if (ex.shape !== shape) ex.shape = 'c'; ex.chain = chain; return; }
    this.flames.push({ x, y, t, shape, chain });
  }

  penaltyKind(): EnemyKind {
    const s = this.stage;
    return s >= 12 ? 'spark' : s >= 6 ? 'wisp' : s >= 3 ? 'hound' : 'moth';
  }

  spawnAt(kind: EnemyKind, x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) this.enemies.push(this.makeEnemy(kind, x, y, 1.0));
  }

  spawnSwarm(kind: EnemyKind, n: number) {
    const spots: { x: number; y: number }[] = [];
    const P = this.player;
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
      if (this.tile(x, y) !== T.Wall && Math.abs(x - P.x) + Math.abs(y - P.y) > 7) spots.push({ x, y });
    }
    for (let i = 0; i < n && spots.length; i++) {
      const p = spots.splice(Math.floor(this.rand() * spots.length), 1)[0];
      this.enemies.push(this.makeEnemy(kind, p.x, p.y, 1.0));
    }
  }

  updateEnemy(e: Enemy, dt: number) {
    e.anim += dt;
    if (e.dying > 0) { e.dying += dt; return; }
    if (e.invuln > 0) e.invuln -= dt;

    if (e.invuln <= 0) {
      const f = this.flameAt(Math.round(e.x), Math.round(e.y));
      if (f) { this.killEnemy(e, f.chain); return; }
    }

    if ((e.tx !== e.fx || e.ty !== e.fy) && !this.enemyCan(e, e.tx, e.ty)) {
      const ox = e.tx, oy = e.ty; e.tx = e.fx; e.ty = e.fy; e.fx = ox; e.fy = oy;
      e.dir = ((e.dir + 2) % 4) as Dir;
    }

    let dist = e.speed * dt;
    let guard = 0;
    while (dist > 0 && guard++ < 4) {
      const dx = e.tx - e.x, dy = e.ty - e.y;
      const rem = Math.abs(dx) + Math.abs(dy);
      if (rem < 1e-6) {
        e.x = e.tx; e.y = e.ty; e.fx = e.tx; e.fy = e.ty;
        const nd = this.chooseDir(e);
        if (nd === null) return;
        e.dir = nd; e.tx = e.x + DX[nd]; e.ty = e.y + DY[nd];
        continue;
      }
      const s = Math.min(rem, dist);
      e.x += Math.sign(dx) * s; e.y += Math.sign(dy) * s;
      dist -= s;
    }
  }

  chooseDir(e: Enemy): Dir | null {
    const opts: Dir[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) if (this.enemyCan(e, e.x + DX[d], e.y + DY[d])) opts.push(d);
    if (!opts.length) return null;
    const P = this.player;
    if (e.smart && this.phase === 'play' && P.alive) {
      const md = Math.abs(P.x - e.x) + Math.abs(P.y - e.y);
      if (md < 9 && this.rand() > 0.15) {
        const d = this.bfsDir(e, Math.round(P.x), Math.round(P.y));
        if (d !== null) return d;
      }
    }
    if (opts.includes(e.dir) && this.rand() > e.turn) return e.dir;
    const back = ((e.dir + 2) % 4) as Dir;
    const fwd = opts.filter(d => d !== back);
    const pool = fwd.length ? fwd : opts;
    return pool[Math.floor(this.rand() * pool.length)];
  }

  bfsDir(e: Enemy, gx: number, gy: number): Dir | null {
    const sx = e.x, sy = e.y;
    const seen = new Int8Array(COLS * ROWS).fill(-1);
    const q: number[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const nx = sx + DX[d], ny = sy + DY[d];
      if (this.enemyCan(e, nx, ny) && seen[ny * COLS + nx] < 0) { seen[ny * COLS + nx] = d; q.push(ny * COLS + nx); }
    }
    let head = 0;
    while (head < q.length) {
      const c = q[head++];
      const cx = c % COLS, cy = (c / COLS) | 0;
      if (cx === gx && cy === gy) return seen[c] as Dir;
      if (head > 220) break;
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d], ny = cy + DY[d];
        const ni = ny * COLS + nx;
        if (this.inside(nx, ny) && seen[ni] < 0 && this.enemyCan(e, nx, ny)) { seen[ni] = seen[c]; q.push(ni); }
      }
    }
    return null;
  }

  killEnemy(e: Enemy, chain: number) {
    e.dying = 0.001;
    const n = (this.chainKills.get(chain) || 0) + 1;
    this.chainKills.set(chain, n);
    const pts = e.pts * Math.pow(2, n - 1);
    this.score += pts;
    this.popup(e.x, e.y, String(pts) + (n > 1 ? ` x${n}` : ''));
    this.burst(e.x, e.y, '#f472b6', 10);
    this.sfx('enemyDie');
  }

  checkPlayer(P: Player) {
    const tx = Math.round(P.x), ty = Math.round(P.y);
    const pw = this.powerAt(tx, ty);
    if (pw) {
      this.applyPower(P, pw.kind);
      this.popup(tx, ty, this.powerLabel(pw.kind));
      this.burst(tx, ty, '#a7f3d0', 16);
      if (this.mode === 'story') this.score += 1000;
      this.powers.splice(this.powers.indexOf(pw), 1);
      this.sfx('pickup');
    }
    if (this.mode === 'story' && this.phase === 'play' && this.doorRevealed() && tx === this.door.x && ty === this.door.y &&
        Math.abs(P.x - tx) < 0.2 && Math.abs(P.y - ty) < 0.2 && this.enemies.length === 0) {
      const bonus = Math.ceil(this.time) * 10;
      this.score += bonus;
      this.popup(tx, ty, `TIME +${bonus}`);
      this.phase = 'clear'; this.phaseT = 0;
      this.sfx('clear');
      return;
    }
    if (P.invuln > 0) return;
    if (!P.flameProof && this.flameAt(tx, ty)) return this.killPlayer(P);
    for (const e of this.enemies) {
      if (e.dying > 0) continue;
      if (Math.abs(e.x - P.x) < 0.62 && Math.abs(e.y - P.y) < 0.62) return this.killPlayer(P);
    }
  }

  killPlayer(P: Player) {
    if (!P.alive) return;
    P.alive = false;
    P.dying = 0.001;
    this.sfx('death');
    if (this.mode === 'story') { this.phase = 'dying'; this.phaseT = 0; }
  }

  applyPower(P: Player, k: PowerKind) {
    switch (k) {
      case 'bomb': P.bombs = Math.min(P.bombs + 1, 10); break;
      case 'flame': P.range = Math.min(P.range + 1, 10); break;
      case 'speed': P.speed = Math.min(P.speed + 0.7, 5.6); break;
      case 'kick': P.kick = true; break;
      case 'remote': P.remote = true; break;
      case 'wallpass': P.wallPass = true; break;
      case 'bombpass': P.bombPass = true; break;
      case 'flameproof': P.flameProof = true; break;
      case 'life': this.lives = Math.min(this.lives + 1, 9); break;
    }
  }

  powerLabel(k: PowerKind): string {
    return ({ bomb: '+1 BOMB', flame: '+1 FLAME', speed: 'SPEED UP', kick: 'KICK', remote: 'REMOTE', wallpass: 'WALL PASS', bombpass: 'BOMB PASS', flameproof: 'FLAMEPROOF', life: '1 UP' } as const)[k];
  }

  // ---------- online sync (host → guest) ----------
  snapshot() {
    const r = (n: number) => Math.round(n * 1000) / 1000;
    return {
      ph: this.phase, pt: r(this.phaseT), rd: this.round, tm: r(this.time), hd: this.hurryDone ? 1 : 0,
      rw: this.roundWinner, sk: r(this.shake),
      g: this.grid.map(row => row.join('')).join(''),
      cr: this.crumbling.map(c => [c.x, c.y, r(c.t)] as [number, number, number]),
      pw: this.powers.map(p => [p.x, p.y, p.kind] as [number, number, PowerKind]),
      pl: this.players.map(p => [r(p.x), r(p.y), p.dir, p.moving ? 1 : 0, r(p.walk), p.speed, p.bombs, p.range,
        (p.kick ? 1 : 0) | (p.remote ? 2 : 0) | (p.wallPass ? 4 : 0) | (p.bombPass ? 8 : 0) | (p.flameProof ? 16 : 0),
        r(p.dying), r(p.invuln), p.alive ? 1 : 0, p.wins]),
      bm: this.bombs.map(b => [b.x, b.y, r(b.px), r(b.py), b.vx, b.vy, r(b.t), b.remote ? 1 : 0, b.owner, b.order, [...b.inside], b.range] as [number, number, number, number, number, number, number, number, number, number, number[], number]),
      fl: this.flames.map(f => [f.x, f.y, r(f.t), f.shape] as [number, number, number, FlameShape]),
    };
  }

  /** guest: copy the host's state. The local player's position is left to prediction. */
  applySnapshot(s: Snapshot, localId: number) {
    this.mode = 'battle';
    this.phase = s.ph; this.phaseT = s.pt; this.round = s.rd; this.time = s.tm; this.hurryDone = !!s.hd;
    this.roundWinner = s.rw; this.shake = Math.max(this.shake, s.sk);
    if (s.g) {
      const g: T[][] = [];
      for (let y = 0; y < ROWS; y++) { const row: T[] = []; for (let x = 0; x < COLS; x++) row.push(Number(s.g[y * COLS + x]) as T); g.push(row); }
      this.grid = g;
    }
    this.crumbling = s.cr.map(([x, y, t]) => ({ x, y, t }));
    this.powers = s.pw.map(([x, y, kind]) => ({ x, y, kind }));
    while (this.players.length < s.pl.length) this.players.push(this.freshPlayer(this.players.length));
    s.pl.forEach((a, i) => {
      const P = this.players[i];
      const f = a[8];
      Object.assign(P, {
        dir: i === localId && P.wantDir !== null ? P.dir : a[2], speed: a[5], bombs: a[6], range: a[7],
        kick: !!(f & 1), remote: !!(f & 2), wallPass: !!(f & 4), bombPass: !!(f & 8), flameProof: !!(f & 16),
        dying: a[9], invuln: a[10], alive: !!a[11], wins: a[12],
      });
      P.netX = a[0]; P.netY = a[1];
      if (i !== localId) { P.moving = !!a[3]; P.walk = a[4]; }
    });
    this.bombs = s.bm.map(b => ({ x: b[0], y: b[1], px: b[2], py: b[3], vx: b[4], vy: b[5], t: b[6], remote: !!b[7], owner: b[8], order: b[9], inside: new Set(b[10]), range: b[11] }));
    this.flames = s.fl.map(([x, y, t, shape]) => ({ x, y, t, shape, chain: 0 }));
    this.enemies = []; // battle has no enemies
    this.door = { x: -5, y: -5 };
  }

  replayFx(e: FxEvent) {
    if (e.k === 'b') this.burst(e.x, e.y, e.c, e.n);
    else if (e.k === 'd') this.debris(e.x, e.y);
    else this.popups.push({ x: e.x, y: e.y, text: e.s, t: 1.2 });
  }

  // ---------- fx ----------
  popup(x: number, y: number, text: string) { this.popups.push({ x, y, text, t: 1.2 }); this.onFx?.({ k: 'p', x, y, s: text }); }

  burst(x: number, y: number, color: string, n: number) {
    this.onFx?.({ k: 'b', x, y, c: color, n });
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2, sp = 1.5 + this.rand() * 4;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.4 + this.rand() * 0.4, size: 0.05 + this.rand() * 0.07, color, kind: 'spark' });
    }
    for (let i = 0; i < 3; i++) {
      this.particles.push({ x: x + (this.rand() - 0.5) * 0.4, y: y + (this.rand() - 0.5) * 0.4, vx: (this.rand() - 0.5) * 0.6, vy: -0.4 - this.rand() * 0.5, life: 0, max: 0.9 + this.rand() * 0.5, size: 0.25 + this.rand() * 0.2, color: '#475569', kind: 'smoke' });
    }
  }

  debris(x: number, y: number) {
    this.onFx?.({ k: 'd', x, y });
    for (let i = 0; i < 10; i++) {
      const a = this.rand() * Math.PI * 2, sp = 1 + this.rand() * 3;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2, life: 0, max: 0.6 + this.rand() * 0.4, size: 0.06 + this.rand() * 0.08, color: this.rand() < 0.5 ? '#c2410c' : '#fb923c', kind: 'debris' });
    }
  }

  updateFx(dt: number) {
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'debris') p.vy += 9 * dt;
      else if (p.kind === 'spark') { p.vx *= 0.92; p.vy *= 0.92; }
    }
    this.particles = this.particles.filter(p => p.life < p.max);
    for (const p of this.popups) { p.t -= dt; p.y -= dt * 0.6; }
    this.popups = this.popups.filter(p => p.t > 0);
    this.shake = Math.max(0, this.shake - dt * 2.2);
  }
}

export type Snapshot = Omit<ReturnType<Game['snapshot']>, 'g'> & { g?: string };
