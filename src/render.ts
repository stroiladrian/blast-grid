// Blast Grid — Canvas 2D renderer. All art is procedural (no image assets).
import { COLS, ROWS, T, Game, STAGE_TIME, BATTLE_TIME, LAST_STAGE, WINS_NEEDED } from './game';
import type { Enemy, Flame, PowerKind, Player } from './game';

export const TILE = 48;
export const HUD = 64;
export const W = COLS * TILE;
export const H = ROWS * TILE + HUD;

const PALETTES = [
  { body: ['#f8fafc', '#cbd5e1'], head: ['#ffffff', '#dbe3ee'], stripe: '#2563eb', feet: '#1e3a8a', eyes: '#22d3ee', tip: '#f97316', label: '#60a5fa' },
  { body: ['#475569', '#1e293b'], head: ['#64748b', '#334155'], stripe: '#dc2626', feet: '#7f1d1d', eyes: '#fbbf24', tip: '#a3e635', label: '#f87171' },
];

const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

type Sprite = HTMLCanvasElement;

function sprite(size: number, scale: number, draw: (c: CanvasRenderingContext2D, s: number) => void): Sprite {
  const cv = document.createElement('canvas');
  cv.width = cv.height = Math.ceil(size * scale);
  const c = cv.getContext('2d')!;
  c.scale(scale, scale);
  draw(c, size);
  return cv;
}

function rr(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export class Renderer {
  c: CanvasRenderingContext2D;
  scale = 1;
  floorA!: Sprite; floorB!: Sprite; wall!: Sprite; border!: Sprite; soft!: Sprite;
  time = 0;
  menuIndex = 0;
  padsConnected = 0;
  localIndex: number | null = null; // online: which player is on this screen
  isGuest = false;
  menuRects: { x: number; y: number; w: number; h: number }[] = [];

  constructor(public canvas: HTMLCanvasElement) {
    this.c = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // layout size (not the on-screen box, which is swapped when the game is turned sideways)
    const el = this.canvas.parentElement!;
    const box = { width: el.clientWidth, height: el.clientHeight };
    const fit = Math.min(box.width / W, box.height / H);
    const cssW = Math.floor(W * fit), cssH = Math.floor(H * fit);
    this.canvas.style.width = cssW + 'px';
    this.canvas.style.height = cssH + 'px';
    this.scale = fit * dpr;
    this.canvas.width = Math.round(W * this.scale);
    this.canvas.height = Math.round(H * this.scale);
    this.buildSprites();
  }

  buildSprites() {
    const s = this.scale;
    this.floorA = sprite(TILE, s, (c, z) => {
      c.fillStyle = '#1f3a34'; c.fillRect(0, 0, z, z);
      c.fillStyle = 'rgba(255,255,255,0.025)'; c.fillRect(2, 2, z - 4, z - 4);
    });
    this.floorB = sprite(TILE, s, (c, z) => {
      c.fillStyle = '#1c352f'; c.fillRect(0, 0, z, z);
      c.fillStyle = 'rgba(255,255,255,0.02)'; c.fillRect(2, 2, z - 4, z - 4);
    });
    const block = (c: CanvasRenderingContext2D, z: number, top: string, mid: string, bot: string) => {
      const g = c.createLinearGradient(0, 0, 0, z);
      g.addColorStop(0, top); g.addColorStop(1, bot);
      c.fillStyle = g; rr(c, 1, 1, z - 2, z - 2, 7); c.fill();
      c.fillStyle = mid; rr(c, 6, 5, z - 12, z - 13, 5); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.18)'; rr(c, 6, 5, z - 12, 4, 2); c.fill();
      c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(4, z - 6, z - 8, 3);
    };
    this.wall = sprite(TILE, s, (c, z) => {
      c.fillStyle = '#1c352f'; c.fillRect(0, 0, z, z);
      block(c, z, '#8a97b8', '#5b6787', '#2c3450');
      c.fillStyle = 'rgba(255,255,255,0.35)';
      for (const [x, y] of [[10, 10], [z - 12, 10], [10, z - 14], [z - 12, z - 14]]) { c.beginPath(); c.arc(x, y, 1.8, 0, 7); c.fill(); }
    });
    this.border = sprite(TILE, s, (c, z) => {
      c.fillStyle = '#121a2e'; c.fillRect(0, 0, z, z);
      block(c, z, '#47527a', '#343e60', '#1a2038');
    });
    this.soft = sprite(TILE, s, (c, z) => {
      c.fillStyle = '#1c352f'; c.fillRect(0, 0, z, z);
      const g = c.createLinearGradient(0, 0, 0, z);
      g.addColorStop(0, '#f08a4b'); g.addColorStop(1, '#a3431c');
      c.fillStyle = g; rr(c, 2, 2, z - 4, z - 4, 6); c.fill();
      // brick courses
      c.strokeStyle = 'rgba(60,20,8,0.55)'; c.lineWidth = 2;
      const rows = 3, h = (z - 4) / rows;
      for (let r = 1; r < rows; r++) { c.beginPath(); c.moveTo(4, 2 + r * h); c.lineTo(z - 4, 2 + r * h); c.stroke(); }
      for (let r = 0; r < rows; r++) {
        const off = r % 2 ? z / 4 : z / 2;
        for (let x = off; x < z - 4; x += z / 2) { c.beginPath(); c.moveTo(x, 4 + r * h); c.lineTo(x, r * h + h); c.stroke(); }
      }
      c.fillStyle = 'rgba(255,255,255,0.18)'; rr(c, 4, 4, z - 8, 3, 2); c.fill();
    });
  }

  draw(g: Game, dt: number) {
    this.time += dt;
    const c = this.c;
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    c.fillStyle = '#0b1020'; c.fillRect(0, 0, W, H);

    this.drawHud(g);

    c.save();
    let sx = 0, sy = 0;
    if (g.shake > 0) { sx = (Math.random() - 0.5) * g.shake * 10; sy = (Math.random() - 0.5) * g.shake * 10; }
    c.translate(sx, HUD + sy);
    c.beginPath(); c.rect(0, 0, W, ROWS * TILE); c.clip();

    this.drawTiles(g);
    this.drawItems(g);
    for (const b of g.bombs) this.drawBomb(b.px, b.py, b.remote ? b.t : 2.4 - b.t, b.remote, b.t);
    this.drawFlames(g.flames);
    for (const e of g.enemies) this.drawEnemy(e);
    if (g.phase !== 'title') g.players.forEach((P, i) => this.drawPlayer(P, i));
    if (this.localIndex !== null && (g.phase === 'intro' || (g.phase === 'play' && g.phaseT < 2))) {
      const P = g.players[this.localIndex];
      if (P) {
        const bx = P.x * TILE + TILE / 2, by = P.y * TILE - 26 + Math.sin(this.time * 6) * 3;
        c.fillStyle = PALETTES[this.localIndex].label;
        c.beginPath(); c.moveTo(bx - 7, by); c.lineTo(bx + 7, by); c.lineTo(bx, by + 8); c.fill();
        c.font = `900 13px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.lineWidth = 4; c.strokeStyle = '#020617'; c.strokeText('YOU', bx, by - 10); c.fillText('YOU', bx, by - 10);
      }
    }
    this.drawParticles(g);
    this.drawPopups(g);
    c.restore();

    this.drawOverlay(g);
  }

  drawTiles(g: Game) {
    const c = this.c;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const t = g.grid[y][x];
      const px = x * TILE, py = y * TILE;
      if (t === T.Wall) {
        const edge = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
        c.drawImage(edge ? this.border : this.wall, px, py, TILE, TILE);
      } else {
        c.drawImage((x + y) % 2 ? this.floorA : this.floorB, px, py, TILE, TILE);
        // soft shadow under the wall above
        if (y > 0 && g.grid[y - 1][x] !== T.Floor) { c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(px, py, TILE, 7); }
        if (t === T.Soft) {
          const cr = g.crumbling.find(k => k.x === x && k.y === y);
          if (cr) {
            const k = 1 - cr.t / 0.5;
            c.save();
            c.globalAlpha = 1 - k;
            c.translate(px + TILE / 2, py + TILE / 2);
            c.scale(1 - k * 0.35, 1 - k * 0.35);
            c.drawImage(this.soft, -TILE / 2, -TILE / 2, TILE, TILE);
            c.globalCompositeOperation = 'lighter';
            c.fillStyle = `rgba(255,140,40,${0.6 * (1 - k)})`;
            c.fillRect(-TILE / 2, -TILE / 2, TILE, TILE);
            c.restore();
          } else c.drawImage(this.soft, px, py, TILE, TILE);
        }
      }
    }
  }

  drawItems(g: Game) {
    const c = this.c;
    if (g.doorRevealed()) {
      const { x, y } = g.door;
      const px = x * TILE, py = y * TILE;
      const open = g.enemies.length === 0;
      const col = open ? '#22c55e' : '#ef4444';
      c.save();
      c.fillStyle = '#0f172a'; rr(c, px + 5, py + 5, TILE - 10, TILE - 10, 8); c.fill();
      c.strokeStyle = '#94a3b8'; c.lineWidth = 3; rr(c, px + 5, py + 5, TILE - 10, TILE - 10, 8); c.stroke();
      const pulse = 0.5 + 0.5 * Math.sin(this.time * (open ? 6 : 2));
      c.shadowColor = col; c.shadowBlur = open ? 12 + pulse * 10 : 6;
      c.fillStyle = col;
      // chevrons pointing in
      for (let i = 0; i < 2; i++) {
        const yy = py + 15 + i * 10;
        c.beginPath(); c.moveTo(px + 15, yy); c.lineTo(px + TILE / 2, yy + 7); c.lineTo(px + TILE - 15, yy); c.lineTo(px + TILE - 15, yy + 4); c.lineTo(px + TILE / 2, yy + 11); c.lineTo(px + 15, yy + 4); c.closePath(); c.fill();
      }
      c.restore();
    }
    for (const p of g.powers) if (g.tile(p.x, p.y) === T.Floor) this.drawPower(p.x, p.y, p.kind);
  }

  drawPower(x: number, y: number, k: PowerKind) {
    const c = this.c;
    const px = x * TILE, py = y * TILE;
    const bob = Math.sin(this.time * 4) * 2;
    c.save();
    c.translate(px + TILE / 2, py + TILE / 2 + bob);
    c.shadowColor = '#a78bfa'; c.shadowBlur = 14;
    const g = c.createLinearGradient(0, -18, 0, 18);
    g.addColorStop(0, '#8b5cf6'); g.addColorStop(1, '#4c1d95');
    c.fillStyle = g; rr(c, -17, -17, 34, 34, 8); c.fill();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.5; rr(c, -17, -17, 34, 34, 8); c.stroke();
    c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.lineCap = 'round'; c.lineJoin = 'round';
    switch (k) {
      case 'bomb':
        c.beginPath(); c.arc(-1, 3, 8, 0, 7); c.fill();
        c.beginPath(); c.moveTo(4, -3); c.quadraticCurveTo(8, -10, 11, -9); c.stroke();
        break;
      case 'flame':
        c.fillStyle = '#fde68a';
        c.beginPath(); c.moveTo(0, -11); c.bezierCurveTo(10, -2, 9, 10, 0, 11); c.bezierCurveTo(-9, 10, -10, -2, 0, -11); c.fill();
        c.fillStyle = '#f97316'; c.beginPath(); c.moveTo(0, -2); c.bezierCurveTo(5, 3, 4, 9, 0, 9); c.bezierCurveTo(-4, 9, -5, 3, 0, -2); c.fill();
        break;
      case 'speed':
        for (const o of [-6, 3]) { c.beginPath(); c.moveTo(o - 3, -8); c.lineTo(o + 4, 0); c.lineTo(o - 3, 8); c.stroke(); }
        break;
      case 'remote':
        rr(c, -6, -4, 12, 15, 3); c.fill();
        c.beginPath(); c.moveTo(0, -4); c.lineTo(0, -11); c.stroke();
        c.fillStyle = '#ef4444'; c.beginPath(); c.arc(0, 2, 2.5, 0, 7); c.fill();
        break;
      case 'wallpass':
        c.globalAlpha = 0.5; c.fillRect(-10, -9, 20, 18); c.globalAlpha = 1;
        c.beginPath(); c.moveTo(-12, 0); c.lineTo(12, 0); c.moveTo(7, -5); c.lineTo(12, 0); c.lineTo(7, 5); c.stroke();
        break;
      case 'bombpass':
        c.globalAlpha = 0.5; c.beginPath(); c.arc(0, 0, 8, 0, 7); c.fill(); c.globalAlpha = 1;
        c.beginPath(); c.moveTo(-12, 0); c.lineTo(12, 0); c.moveTo(7, -5); c.lineTo(12, 0); c.lineTo(7, 5); c.stroke();
        break;
      case 'flameproof':
        c.beginPath(); c.moveTo(0, -11); c.lineTo(9, -7); c.lineTo(8, 3); c.quadraticCurveTo(5, 9, 0, 11); c.quadraticCurveTo(-5, 9, -8, 3); c.lineTo(-9, -7); c.closePath(); c.fill();
        c.fillStyle = '#7c3aed'; c.beginPath(); c.moveTo(0, -5); c.bezierCurveTo(5, 0, 4, 6, 0, 6); c.bezierCurveTo(-4, 6, -5, 0, 0, -5); c.fill();
        break;
      case 'kick':
        // boot
        c.beginPath(); c.moveTo(-7, -10); c.lineTo(1, -10); c.lineTo(1, 1); c.lineTo(10, 3); c.quadraticCurveTo(12, 9, 8, 9); c.lineTo(-7, 9); c.closePath(); c.fill();
        c.fillStyle = '#7c3aed'; c.fillRect(-7, 5, 17, 2);
        c.strokeStyle = '#fde68a'; c.lineWidth = 2;
        c.beginPath(); c.moveTo(-13, 2); c.lineTo(-9, 2); c.moveTo(-13, 6); c.lineTo(-10, 6); c.stroke();
        break;
      case 'life':
        c.fillStyle = '#fb7185';
        c.beginPath(); c.moveTo(0, 10); c.bezierCurveTo(-14, 0, -8, -12, 0, -4); c.bezierCurveTo(8, -12, 14, 0, 0, 10); c.fill();
        break;
    }
    c.restore();
  }

  drawBomb(x: number, y: number, age: number, remote: boolean, raw: number) {
    const c = this.c;
    const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2 + 3;
    const urgency = remote ? 0 : Math.max(0, 1 - raw / 2.4);
    const pulse = 1 + Math.sin(age * (6 + urgency * 14)) * (0.05 + urgency * 0.05);
    c.save();
    c.translate(cx, cy);
    c.fillStyle = 'rgba(0,0,0,0.3)'; c.beginPath(); c.ellipse(0, 15, 13, 4, 0, 0, 7); c.fill();
    c.scale(pulse, pulse);
    const g = c.createRadialGradient(-5, -6, 2, 0, 0, 16);
    g.addColorStop(0, '#64748b'); g.addColorStop(0.5, '#1e293b'); g.addColorStop(1, '#020617');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, 15, 0, 7); c.fill();
    if (urgency > 0.6 && Math.sin(age * 30) > 0) { c.fillStyle = 'rgba(239,68,68,0.35)'; c.beginPath(); c.arc(0, 0, 15, 0, 7); c.fill(); }
    c.fillStyle = '#334155'; rr(c, -5, -19, 10, 6, 2); c.fill();
    c.strokeStyle = '#d6b48a'; c.lineWidth = 2.2; c.lineCap = 'round';
    c.beginPath(); c.moveTo(0, -19); c.quadraticCurveTo(4, -26, 9, -24); c.stroke();
    // spark
    c.globalCompositeOperation = 'lighter';
    const sp = 3 + Math.random() * 3;
    c.fillStyle = '#fde047'; c.beginPath(); c.arc(9, -24, sp, 0, 7); c.fill();
    c.fillStyle = '#fb923c'; c.beginPath(); c.arc(9, -24, sp * 1.8, 0, 7); c.globalAlpha = 0.35; c.fill();
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    if (remote) {
      c.fillStyle = Math.sin(age * 8) > 0 ? '#ef4444' : '#7f1d1d';
      c.beginPath(); c.arc(0, 2, 4, 0, 7); c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.ellipse(-6, -6, 4, 2.5, -0.6, 0, 7); c.fill();
    c.restore();
  }

  drawFlames(fl: Flame[]) {
    const c = this.c;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const f of fl) {
      const k = Math.min(1, f.t / 0.55);
      const grow = k > 0.85 ? (1 - k) / 0.15 : 1; // quick expand
      const w = (TILE * 0.78) * Math.sin(Math.min(1, k * 1.15) * Math.PI * 0.5) * (0.6 + 0.4 * grow);
      const cx = f.x * TILE + TILE / 2, cy = f.y * TILE + TILE / 2;
      const layers: [string, number][] = [['rgba(249,115,22,0.55)', 1.0], ['rgba(250,204,21,0.7)', 0.68], ['rgba(255,255,255,0.9)', 0.34]];
      for (const [col, m] of layers) {
        c.fillStyle = col;
        const ww = w * m;
        const half = TILE / 2 + 1;
        switch (f.shape) {
          case 'c': c.beginPath(); c.arc(cx, cy, ww * 0.62, 0, 7); c.fill(); c.fillRect(cx - half, cy - ww / 2, half * 2, ww); c.fillRect(cx - ww / 2, cy - half, ww, half * 2); break;
          case 'h': c.fillRect(cx - half, cy - ww / 2, half * 2, ww); break;
          case 'v': c.fillRect(cx - ww / 2, cy - half, ww, half * 2); break;
          case 'r': c.fillRect(cx - half, cy - ww / 2, half, ww); c.beginPath(); c.arc(cx, cy, ww / 2, 0, 7); c.fill(); break;
          case 'l': c.fillRect(cx, cy - ww / 2, half, ww); c.beginPath(); c.arc(cx, cy, ww / 2, 0, 7); c.fill(); break;
          case 'd': c.fillRect(cx - ww / 2, cy - half, ww, half); c.beginPath(); c.arc(cx, cy, ww / 2, 0, 7); c.fill(); break;
          case 'u': c.fillRect(cx - ww / 2, cy, ww, half); c.beginPath(); c.arc(cx, cy, ww / 2, 0, 7); c.fill(); break;
        }
      }
      // glow
      const rg = c.createRadialGradient(cx, cy, 0, cx, cy, TILE * 0.9);
      rg.addColorStop(0, `rgba(255,170,60,${0.25 * k})`); rg.addColorStop(1, 'rgba(255,120,0,0)');
      c.fillStyle = rg; c.fillRect(cx - TILE, cy - TILE, TILE * 2, TILE * 2);
    }
    c.restore();
  }

  drawPlayer(P: Player, idx: number) {
    const c = this.c;
    const pal = PALETTES[idx % PALETTES.length];
    const cx = P.x * TILE + TILE / 2, cy = P.y * TILE + TILE / 2;
    if (P.invuln > 0 && P.invuln < 50 && Math.sin(this.time * 40) > 0) return;
    if (P.dying > 1.6) return;
    c.save();
    c.translate(cx, cy);
    if (P.dying > 0) {
      const k = Math.min(1, P.dying / 1.4);
      c.rotate(k * Math.PI * 4);
      c.scale(1 - k * 0.9, 1 - k * 0.9);
      c.globalAlpha = 1 - k * 0.6;
    }
    const bounce = P.moving ? Math.abs(Math.sin(P.walk * Math.PI)) * 2.5 : Math.sin(this.time * 3) * 0.8;
    // shadow
    c.fillStyle = 'rgba(0,0,0,0.3)'; c.beginPath(); c.ellipse(0, 17, 13, 4, 0, 0, 7); c.fill();
    // feet
    const step = P.moving ? Math.sin(P.walk * Math.PI) * 4 : 0;
    c.fillStyle = pal.feet;
    rr(c, -11 + step * 0.3, 10 - Math.max(0, step), 9, 7, 3); c.fill();
    rr(c, 2 - step * 0.3, 10 - Math.max(0, -step), 9, 7, 3); c.fill();
    c.translate(0, -bounce);
    // body
    const bg = c.createLinearGradient(0, -6, 0, 14);
    bg.addColorStop(0, pal.body[0]); bg.addColorStop(1, pal.body[1]);
    c.fillStyle = bg; rr(c, -11, -3, 22, 16, 6); c.fill();
    c.fillStyle = pal.stripe; rr(c, -11, 4, 22, 4, 2); c.fill();
    // head
    const hg = c.createLinearGradient(0, -24, 0, -2);
    hg.addColorStop(0, pal.head[0]); hg.addColorStop(1, pal.head[1]);
    c.fillStyle = hg; c.beginPath(); c.arc(0, -12, 12, 0, 7); c.fill();
    // visor
    const lookX = [0, 3, 0, -3][P.dir], lookY = [-2, 0, 2, 0][P.dir];
    if (P.dir !== 0) {
      c.fillStyle = '#0f172a'; rr(c, -8 + lookX, -17 + lookY, 16, 10, 5); c.fill();
      c.fillStyle = pal.eyes; c.shadowColor = pal.eyes; c.shadowBlur = 6;
      const blink = Math.sin(this.time * 1.7) > 0.97 ? 0.3 : 1;
      rr(c, -5 + lookX, -14 + lookY, 3, 4 * blink, 1.5); c.fill();
      rr(c, 2 + lookX, -14 + lookY, 3, 4 * blink, 1.5); c.fill();
      c.shadowBlur = 0;
    } else {
      c.fillStyle = pal.head[1]; c.beginPath(); c.arc(0, -12, 8, 0, 7); c.fill();
    }
    // antenna
    c.strokeStyle = '#94a3b8'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -24); c.lineTo(0, -29); c.stroke();
    c.fillStyle = pal.tip; c.shadowColor = pal.tip; c.shadowBlur = 8 + Math.sin(this.time * 8) * 4;
    c.beginPath(); c.arc(0, -30, 3.2, 0, 7); c.fill();
    c.shadowBlur = 0;
    if (P.kick) { c.fillStyle = pal.stripe; rr(c, -12, 11, 24, 3, 1.5); c.fill(); }
    if (P.flameProof) { c.strokeStyle = 'rgba(167,139,250,0.7)'; c.lineWidth = 2; c.beginPath(); c.arc(0, -6, 24 + Math.sin(this.time * 5) * 1.5, 0, 7); c.stroke(); }
    c.restore();
  }

  drawEnemy(e: Enemy) {
    const c = this.c;
    const cx = e.x * TILE + TILE / 2, cy = e.y * TILE + TILE / 2;
    const t = e.anim;
    c.save();
    c.translate(cx, cy);
    if (e.dying > 0) {
      const k = e.dying / 0.9;
      c.globalAlpha = 1 - k;
      c.scale(1 + k * 0.4, 1 - k * 0.8);
    } else if (e.invuln > 0) c.globalAlpha = 0.5 + 0.5 * Math.sin(t * 30);
    c.fillStyle = 'rgba(0,0,0,0.28)'; c.beginPath(); c.ellipse(0, 16, 12, 4, 0, 0, 7); c.fill();
    const lx = [0, 3, 0, -3][e.dir], ly = [-2, 0, 2, 0][e.dir];
    const eyes = (y: number, sep: number, r: number, pupil = '#111827') => {
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(-sep, y, r, 0, 7); c.arc(sep, y, r, 0, 7); c.fill();
      c.fillStyle = pupil;
      c.beginPath(); c.arc(-sep + lx * 0.6, y + ly * 0.6, r * 0.5, 0, 7); c.arc(sep + lx * 0.6, y + ly * 0.6, r * 0.5, 0, 7); c.fill();
    };
    switch (e.kind) {
      case 'drip': {
        const wob = Math.sin(t * 5) * 1.5;
        const g = c.createLinearGradient(0, -18, 0, 14);
        g.addColorStop(0, '#f9a8d4'); g.addColorStop(1, '#db2777');
        c.fillStyle = g;
        c.beginPath(); c.moveTo(0, -18 - wob);
        c.bezierCurveTo(14, -6, 16 + wob, 14, 0, 14);
        c.bezierCurveTo(-16 - wob, 14, -14, -6, 0, -18 - wob); c.fill();
        eyes(0, 5, 4);
        break;
      }
      case 'moth': {
        const flap = Math.abs(Math.sin(t * 14));
        c.fillStyle = 'rgba(196,181,253,0.8)';
        c.beginPath(); c.ellipse(-12, -4, 9, 12 * flap + 3, -0.5, 0, 7); c.ellipse(12, -4, 9, 12 * flap + 3, 0.5, 0, 7); c.fill();
        const g = c.createRadialGradient(-3, -5, 2, 0, 0, 14);
        g.addColorStop(0, '#c4b5fd'); g.addColorStop(1, '#6d28d9');
        c.fillStyle = g; c.beginPath(); c.arc(0, 0, 12, 0, 7); c.fill();
        eyes(-2, 4.5, 3.5);
        break;
      }
      case 'hound': {
        const g = c.createLinearGradient(0, -16, 0, 14);
        g.addColorStop(0, '#fdba74'); g.addColorStop(1, '#c2410c');
        c.fillStyle = g;
        c.beginPath(); c.moveTo(-13, -8); c.lineTo(-9, -19); c.lineTo(-3, -10); c.lineTo(3, -10); c.lineTo(9, -19); c.lineTo(13, -8);
        c.lineTo(14, 8); c.quadraticCurveTo(0, 18, -14, 8); c.closePath(); c.fill();
        eyes(-2, 5, 3.5, '#7f1d1d');
        c.strokeStyle = '#431407'; c.lineWidth = 2; c.beginPath(); c.moveTo(-5, 8); c.lineTo(-2, 6); c.lineTo(1, 8); c.lineTo(4, 6); c.stroke();
        break;
      }
      case 'wisp': {
        c.globalAlpha *= 0.85;
        const g = c.createLinearGradient(0, -16, 0, 16);
        g.addColorStop(0, '#a5f3fc'); g.addColorStop(1, 'rgba(8,145,178,0.4)');
        c.fillStyle = g;
        c.beginPath(); c.arc(0, -3, 13, Math.PI, 0);
        for (let i = 0; i <= 4; i++) { const xx = 13 - i * 6.5; c.lineTo(xx, 12 + Math.sin(t * 8 + i) * 3); }
        c.closePath(); c.fill();
        eyes(-3, 5, 3.5, '#164e63');
        break;
      }
      case 'spark': {
        c.rotate(t * 4);
        c.shadowColor = '#fde047'; c.shadowBlur = 14;
        c.fillStyle = '#facc15';
        c.beginPath();
        for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, r = i % 2 ? 7 : 16; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        c.closePath(); c.fill();
        c.shadowBlur = 0;
        c.rotate(-t * 4);
        eyes(0, 4, 3);
        break;
      }
    }
    c.restore();
  }

  drawParticles(g: Game) {
    const c = this.c;
    for (const p of g.particles) {
      const k = 1 - p.life / p.max;
      const px = p.x * TILE + TILE / 2, py = p.y * TILE + TILE / 2;
      if (p.kind === 'smoke') {
        c.fillStyle = `rgba(71,85,105,${0.18 * k * k})`;
        c.beginPath(); c.arc(px, py, (p.size + (1 - k) * 0.3) * TILE, 0, 7); c.fill();
      } else {
        c.globalAlpha = k;
        c.fillStyle = p.color;
        const s = p.size * TILE;
        if (p.kind === 'debris') c.fillRect(px - s / 2, py - s / 2, s, s);
        else { c.beginPath(); c.arc(px, py, s * 0.6, 0, 7); c.fill(); }
        c.globalAlpha = 1;
      }
    }
  }

  drawPopups(g: Game) {
    const c = this.c;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `800 14px ${FONT}`;
    for (const p of g.popups) {
      c.globalAlpha = Math.min(1, p.t * 2);
      const px = p.x * TILE + TILE / 2, py = p.y * TILE + TILE / 2 - 10;
      c.lineWidth = 4; c.strokeStyle = 'rgba(2,6,23,0.85)'; c.strokeText(p.text, px, py);
      c.fillStyle = '#fef08a'; c.fillText(p.text, px, py);
    }
    c.globalAlpha = 1;
  }

  drawHud(g: Game) {
    const c = this.c;
    c.fillStyle = '#0f172a'; c.fillRect(0, 0, W, HUD);
    c.fillStyle = '#1e293b'; c.fillRect(0, HUD - 2, W, 2);
    c.textBaseline = 'middle';
    const label = (x: number, l: string, v: string, col = '#f8fafc', align: CanvasTextAlign = 'left') => {
      c.textAlign = align;
      c.font = `600 11px ${FONT}`; c.fillStyle = '#64748b'; c.fillText(l, x, 20);
      c.font = `800 20px ${FONT}`; c.fillStyle = col; c.fillText(v, x, 42);
    };
    const t = Math.max(0, Math.ceil(g.time));
    const tags = (P: Player) => [P.kick && 'KICK', P.remote && 'RC', P.wallPass && 'WP', P.bombPass && 'BP', P.flameProof && 'FP'].filter(Boolean) as string[];
    const drawTags = (list: string[], x: number, y: number, align: 'left' | 'right') => {
      c.font = `800 10px ${FONT}`; c.textAlign = 'center';
      for (const tg of align === 'right' ? [...list].reverse() : list) {
        const w = c.measureText(tg).width + 10;
        const bx = align === 'right' ? x - w : x;
        c.fillStyle = '#4c1d95'; rr(c, bx, y, w, 16, 4); c.fill();
        c.fillStyle = '#ddd6fe'; c.fillText(tg, bx + w / 2, y + 8.5);
        x += align === 'right' ? -(w + 4) : w + 4;
      }
    };
    const stats = (P: Player) => `BOMBS ${P.bombs}  FLAME ${P.range}  SPEED ${Math.round((P.speed - 3.4) / 0.7) + 1}`;

    if (g.mode === 'battle') {
      g.players.forEach((P, i) => {
        const left = i === 0;
        const x = left ? 18 : W - 18;
        const pal = PALETTES[i];
        c.textAlign = left ? 'left' : 'right';
        c.font = `800 16px ${FONT}`; c.fillStyle = pal.label;
        c.fillText(`P${i + 1}${this.localIndex === i ? ' (YOU)' : ''}`, x, 20);
        // win pips
        for (let k = 0; k < WINS_NEEDED; k++) {
          const off = this.localIndex === i ? 76 : 34;
          const px = left ? x + off + k * 16 : x - off - k * 16;
          c.fillStyle = k < P.wins ? '#fde68a' : '#1e293b';
          c.beginPath(); c.arc(px, 20, 5.5, 0, 7); c.fill();
        }
        c.font = `700 11px ${FONT}`; c.fillStyle = P.alive ? '#94a3b8' : '#475569';
        c.textAlign = left ? 'left' : 'right';
        c.fillText(P.alive ? stats(P) : 'OUT', x, 40);
        const tg = tags(P);
        if (P.alive && tg.length) drawTags(tg, left ? x + 200 : x - 200, 32, left ? 'left' : 'right');
      });
      label(W / 2, `ROUND ${g.round}`, g.hurryDone ? 'SUDDEN DEATH' : `${t}`, g.hurryDone || t <= 15 ? '#f87171' : '#f8fafc', 'center');
      c.fillStyle = '#1e293b'; rr(c, W / 2 - 55, 56, 110, 4, 2); c.fill();
      c.fillStyle = t <= 15 ? '#ef4444' : '#38bdf8'; rr(c, W / 2 - 55, 56, 110 * (g.time / BATTLE_TIME), 4, 2); c.fill();
      return;
    }

    label(18, 'STAGE', `${g.stage}`);
    label(96, 'TIME', `${t}`, t <= 30 ? '#f87171' : '#f8fafc');
    c.fillStyle = '#1e293b'; rr(c, 150, 38, 110, 6, 3); c.fill();
    c.fillStyle = t <= 30 ? '#ef4444' : '#38bdf8'; rr(c, 150, 38, 110 * Math.max(0, g.time / STAGE_TIME), 6, 3); c.fill();
    label(W / 2, 'SCORE', String(g.score).padStart(7, '0'), '#fde68a', 'center');
    c.textAlign = 'left';
    c.font = `600 11px ${FONT}`; c.fillStyle = '#64748b'; c.fillText('LIVES', 548, 20);
    for (let i = 0; i < Math.min(g.lives, 6); i++) {
      c.fillStyle = '#f8fafc'; c.beginPath(); c.arc(556 + i * 18, 42, 7, 0, 7); c.fill();
      c.fillStyle = '#f97316'; c.beginPath(); c.arc(556 + i * 18, 33, 2.2, 0, 7); c.fill();
      c.fillStyle = '#0f172a'; rr(c, 552 + i * 18, 39, 8, 4, 2); c.fill();
    }
    const P = g.player;
    c.font = `700 12px ${FONT}`; c.textAlign = 'right'; c.fillStyle = '#94a3b8';
    c.fillText(stats(P), W - 18, 20);
    drawTags(tags(P), W - 18, 34, 'right');
  }

  menuHit(x: number, y: number): number | null {
    const i = this.menuRects.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    return i < 0 ? null : i;
  }

  drawOverlay(g: Game) {
    const c = this.c;
    const midY = HUD + (ROWS * TILE) / 2;
    const panel = (alpha: number) => { c.fillStyle = `rgba(2,6,23,${alpha})`; c.fillRect(0, HUD, W, ROWS * TILE); };
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const big = (txt: string, y: number, col = '#f8fafc', size = 56) => {
      c.font = `900 ${size}px ${FONT}`;
      c.lineWidth = 8; c.strokeStyle = '#020617'; c.strokeText(txt, W / 2, y);
      c.fillStyle = col; c.fillText(txt, W / 2, y);
    };
    const small = (txt: string, y: number, col = '#cbd5e1', size = 16, weight = 600) => {
      c.font = `${weight} ${size}px ${FONT}`; c.fillStyle = col; c.fillText(txt, W / 2, y);
    };
    const touch = matchMedia('(pointer: coarse)').matches;
    switch (g.phase) {
      case 'title': {
        panel(0.74);
        const glow = 0.5 + 0.5 * Math.sin(this.time * 2);
        c.save(); c.shadowColor = '#f97316'; c.shadowBlur = 20 + glow * 20;
        big('BLAST GRID', midY - 160, '#fb923c', 72);
        c.restore();
        small('A maze-demolition arcade reimagining', midY - 108, '#94a3b8', 16, 500);
        this.drawBombAt(W / 2, midY - 52);
        const opts = ['1 PLAYER  •  STORY', '2 PLAYERS  •  SAME COMPUTER', '2 PLAYERS  •  ONLINE'];
        this.menuRects = opts.map((_, i) => ({ x: W / 2 - 170, y: midY - 6 + i * 50, w: 340, h: 42 }));
        opts.forEach((o, i) => {
          const r = this.menuRects[i], on = i === this.menuIndex;
          c.fillStyle = on ? '#f97316' : 'rgba(15,23,42,0.9)';
          rr(c, r.x, r.y, r.w, r.h, 8); c.fill();
          c.strokeStyle = on ? '#fdba74' : '#334155'; c.lineWidth = 1.5; rr(c, r.x, r.y, r.w, r.h, 8); c.stroke();
          c.font = `800 17px ${FONT}`; c.fillStyle = on ? '#1c0a02' : '#cbd5e1';
          c.fillText(o, W / 2, r.y + r.h / 2 + 1);
        });
        const help = this.menuIndex === 2
          ? ['Play a friend on another computer or phone. One of you hosts,', 'the other joins with a 4-character code. Free, no account needed.']
          : this.menuIndex === 0
          ? [touch ? 'Pad to move  •  BOMB to drop  •  DET to detonate' : 'Arrows / WASD move  •  Space bomb  •  X detonate  •  P pause  •  M sound',
             'Clear every enemy, then find the exit hidden under a block.']
          : ['P1: WASD + Space (G detonate)   •   P2: Arrows + Enter (. detonate)',
             this.padsConnected ? `${this.padsConnected} controller${this.padsConnected > 1 ? 's' : ''} connected: pad 1 is P1, pad 2 is P2` : 'Game controllers work too. First to 3 round wins takes the match.'];
        small(help[0], midY + 152, '#94a3b8', 13, 600);
        small(help[1], midY + 172, '#64748b', 13, 500);
        small(touch ? 'Tap a mode to start' : 'Up / Down to choose  •  Enter to start', midY + 202, '#f8fafc', 13, 700);
        if (g.hiScore > 0) small(`STORY BEST ${g.hiScore}`, midY + 226, '#fde68a', 12, 800);
        break;
      }
      case 'intro':
        panel(0.55 * Math.max(0, 1 - Math.max(0, g.phaseT - 1.4) / 0.6));
        if (g.phaseT < 1.8) {
          if (g.mode === 'battle') { big(`ROUND ${g.round}`, midY - 10); small(`P1 ${g.players[0].wins}  —  ${g.players[1].wins} P2`, midY + 40, '#94a3b8', 18, 800); }
          else { big(`STAGE ${g.stage}`, midY - 10); small(g.stage === LAST_STAGE ? 'FINAL STAGE' : 'GET READY', midY + 40, '#94a3b8', 16, 700); }
        }
        break;
      case 'clear':
        panel(Math.min(0.5, g.phaseT));
        big('STAGE CLEAR', midY - 10, '#4ade80');
        small(`Score ${g.score}`, midY + 40, '#fde68a', 18, 800);
        break;
      case 'gameover':
        panel(0.75);
        big('GAME OVER', midY - 30, '#f87171');
        small(`Score ${g.score}   •   Best ${g.hiScore}`, midY + 24, '#fde68a', 18, 800);
        if (g.phaseT > 1 && Math.sin(this.time * 4) > -0.3) small(touch ? 'TAP TO CONTINUE' : 'PRESS ENTER TO CONTINUE', midY + 70, '#f8fafc', 16, 800);
        break;
      case 'won':
        panel(0.75);
        big('YOU CLEARED THE GRID', midY - 30, '#4ade80', 44);
        small(`Final score ${g.score}`, midY + 24, '#fde68a', 18, 800);
        if (g.phaseT > 1) small(touch ? 'TAP TO CONTINUE' : 'PRESS ENTER TO CONTINUE', midY + 70, '#f8fafc', 16, 800);
        break;
      case 'roundEnd': {
        if (g.phaseT < 0.4) break;
        panel(Math.min(0.5, g.phaseT - 0.4));
        const w = g.roundWinner;
        if (w === null || w < 0) big('DRAW', midY - 10, '#cbd5e1');
        else big(this.localIndex === null ? `P${w + 1} WINS THE ROUND` : w === this.localIndex ? 'YOU WIN THE ROUND' : 'YOU LOSE THE ROUND', midY - 10, PALETTES[w].label, 44);
        small(`P1 ${g.players[0].wins}  —  ${g.players[1].wins} P2`, midY + 40, '#fde68a', 18, 800);
        break;
      }
      case 'matchEnd': {
        panel(0.75);
        const win = g.players.findIndex(p => p.wins >= WINS_NEEDED);
        big(this.localIndex === null ? `PLAYER ${win + 1} WINS!` : win === this.localIndex ? 'YOU WIN!' : 'YOU LOSE', midY - 30, PALETTES[Math.max(0, win)].label, 52);
        small(`Final  P1 ${g.players[0].wins}  —  ${g.players[1].wins} P2`, midY + 24, '#fde68a', 18, 800);
        if (this.isGuest) small('Waiting for the host to start a rematch…  (Esc to leave)', midY + 70, '#94a3b8', 15, 700);
        else if (g.phaseT > 1 && Math.sin(this.time * 4) > -0.3) small(this.localIndex !== null ? 'PRESS ENTER FOR A REMATCH  •  ESC TO LEAVE' : touch ? 'TAP TO CONTINUE' : 'PRESS ENTER TO CONTINUE', midY + 70, '#f8fafc', 16, 800);
        break;
      }
      case 'play':
        if (g.paused) { panel(0.6); big('PAUSED', midY); small('Press P to resume', midY + 44); }
        else if (g.hurryDone && g.time === 0 && g.phaseT % 1 < 0.5) small(g.mode === 'battle' ? 'SUDDEN DEATH — THE ARENA IS CLOSING' : 'HURRY!', HUD + 24, '#f87171', 16, 900);
        break;
    }
  }

  drawBombAt(x: number, y: number) {
    const c = this.c;
    c.save();
    c.translate(x, y);
    c.scale(1.6, 1.6);
    c.translate(-TILE / 2, -TILE / 2 - 3);
    this.drawBomb(0, 0, this.time, false, 1.2 + Math.sin(this.time) * 0.5);
    c.restore();
  }
}
