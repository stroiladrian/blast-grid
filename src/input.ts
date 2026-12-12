// Keyboard, gamepad and touch input, reduced to "codes".
// Keyboard codes are KeyboardEvent.code; gamepads add Pad0Up, Pad1A, ...;
// touch adds TouchUp, TouchBomb, ... The most recently pressed direction wins.
import type { Dir } from './game';

export type DirMap = Record<string, Dir>;

const PAD_BTN: Record<number, string> = { 0: 'A', 1: 'B', 2: 'X', 3: 'Y', 9: 'Start', 12: 'Up', 13: 'Down', 14: 'Left', 15: 'Right' };
const PAD_DIRS = ['Up', 'Right', 'Down', 'Left'];

export function padDirs(i: number): DirMap {
  return { [`Pad${i}Up`]: 0, [`Pad${i}Right`]: 1, [`Pad${i}Down`]: 2, [`Pad${i}Left`]: 3 };
}
export const TOUCH_DIRS: DirMap = { TouchUp: 0, TouchRight: 1, TouchDown: 2, TouchLeft: 3 };
export const WASD: DirMap = { KeyW: 0, KeyD: 1, KeyS: 2, KeyA: 3 };
export const ARROWS: DirMap = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };

const GAME_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash']);

export class Input {
  private held: string[] = [];
  private pressed = new Set<string>();
  private padPrev: Set<string>[] = [new Set(), new Set()];
  any = false;
  padsConnected = 0;

  constructor() {
    window.addEventListener('keydown', e => {
      const tg = e.target as HTMLElement | null;
      if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'BUTTON')) { if (e.code === 'Escape') this.down(e.code); return; }
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      this.any = true;
      if (e.repeat) return;
      this.down(e.code);
    });
    window.addEventListener('keyup', e => this.up(e.code));
    window.addEventListener('blur', () => { this.held = []; });
    this.setupTouch();
  }

  private down(code: string) {
    if (!this.held.includes(code)) this.held.push(code);
    this.pressed.add(code);
  }
  private up(code: string) { this.held = this.held.filter(c => c !== code); }

  /** last-pressed held direction among the given maps */
  dir(...maps: DirMap[]): Dir | null {
    for (let i = this.held.length - 1; i >= 0; i--) {
      for (const m of maps) { const d = m[this.held[i]]; if (d !== undefined) return d; }
    }
    return null;
  }

  hit(...codes: string[]) { return codes.some(c => this.pressed.has(c)); }

  pollPads() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let n = 0;
    for (let i = 0; i < 2; i++) {
      const p = pads[i];
      const now = new Set<string>();
      if (p && p.connected) {
        n++;
        p.buttons.forEach((b, bi) => { if (b.pressed && PAD_BTN[bi]) now.add(PAD_BTN[bi]); });
        const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
        if (Math.max(Math.abs(ax), Math.abs(ay)) > 0.5) now.add(Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? 'Right' : 'Left') : (ay > 0 ? 'Down' : 'Up'));
      }
      const prev = this.padPrev[i];
      for (const b of now) if (!prev.has(b)) { this.down(`Pad${i}${b}`); this.any = true; }
      for (const b of prev) if (!now.has(b)) this.up(`Pad${i}${b}`);
      this.padPrev[i] = now;
    }
    this.padsConnected = n;
  }

  private setupTouch() {
    const pad = document.getElementById('dpad');
    const knob = document.getElementById('dpad-knob');
    const bombBtn = document.getElementById('btn-bomb');
    const detBtn = document.getElementById('btn-det');
    if (!pad || !knob || !bombBtn || !detBtn) return;
    let padId: number | null = null;
    const setDir = (code: string | null) => {
      for (const c of Object.keys(TOUCH_DIRS)) if (c !== code) this.up(c);
      if (code && !this.held.includes(code)) this.down(code);
    };
    const update = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      // game turned 90° clockwise on screen: convert the finger movement into game directions
      if (document.documentElement.classList.contains('rot')) { const t = dx; dx = dy; dy = -t; }
      const len = Math.hypot(dx, dy);
      const max = r.width * 0.3;
      const k = len > max ? max / len : 1;
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      if (len < r.width * 0.12) { setDir(null); return; }
      setDir('Touch' + PAD_DIRS[Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0)]);
    };
    pad.addEventListener('pointerdown', e => {
      e.preventDefault(); this.any = true;
      padId = e.pointerId; pad.setPointerCapture(e.pointerId); update(e);
    });
    pad.addEventListener('pointermove', e => { if (e.pointerId === padId) update(e); });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== padId) return;
      padId = null; setDir(null); knob.style.transform = '';
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    const press = (el: HTMLElement, code: string) => {
      el.addEventListener('pointerdown', e => { e.preventDefault(); this.any = true; el.classList.add('down'); this.pressed.add(code); });
      const up = () => el.classList.remove('down');
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up);
    };
    press(bombBtn, 'TouchBomb');
    press(detBtn, 'TouchDet');
  }

  /** synthetic press, e.g. from a click on the canvas menu */
  tap(code: string) { this.pressed.add(code); this.any = true; }

  endFrame() { this.pressed.clear(); this.any = false; }
}
