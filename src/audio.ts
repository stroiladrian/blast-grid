// Synthesised sound effects and an original chiptune loop (Web Audio, no assets).
import type { Sfx } from './game';

export class SoundSystem {
  ctx: AudioContext | null = null;
  master!: GainNode;
  musicGain!: GainNode;
  sfxGain!: GainNode;
  noise!: AudioBuffer;
  muted = false;
  musicOn = true;
  private nextNote = 0;
  private step = 0;
  private timer: number | null = null;
  tempo = 1;

  constructor() {
    try { this.muted = localStorage.getItem('blastgrid.muted') === '1'; } catch { /* ignore */ }
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);
    this.musicGain = ctx.createGain(); this.musicGain.gain.value = 0.22; this.musicGain.connect(this.master);
    this.sfxGain = ctx.createGain(); this.sfxGain.gain.value = 0.7; this.sfxGain.connect(this.master);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('blastgrid.muted', this.muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, when = 0, dest?: AudioNode) {
    const c = this.ctx!; const t = c.currentTime + when;
    const o = c.createOscillator(); const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  private noiseHit(dur: number, vol: number, freq: number, when = 0) {
    const c = this.ctx!; const t = c.currentTime + when;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(120, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.sfxGain);
    s.start(t, Math.random() * 0.5); s.stop(t + dur);
  }

  play(s: Sfx) {
    if (!this.ctx) return;
    switch (s) {
      case 'place': this.tone('square', 330, 220, 0.09, 0.25); break;
      case 'explode':
        this.noiseHit(0.7, 0.9, 2400);
        this.tone('sine', 120, 40, 0.45, 0.7);
        break;
      case 'pickup':
        [523, 659, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, 0.12, 0.35, i * 0.06));
        break;
      case 'enemyDie': this.tone('square', 880, 110, 0.35, 0.22); break;
      case 'death':
        this.tone('sawtooth', 660, 70, 1.1, 0.3);
        this.tone('square', 440, 50, 1.2, 0.15, 0.1);
        break;
      case 'clear':
        [523, 659, 784, 659, 784, 1047].forEach((f, i) => this.tone('square', f, f, 0.16, 0.22, i * 0.11));
        break;
      case 'doorOpen':
        [784, 988, 1175].forEach((f, i) => this.tone('triangle', f, f, 0.2, 0.3, i * 0.08));
        break;
      case 'start':
        [392, 523, 659, 784].forEach((f, i) => this.tone('square', f, f, 0.13, 0.2, i * 0.09));
        break;
      case 'hurry':
        for (let i = 0; i < 4; i++) this.tone('square', 988, 988, 0.08, 0.25, i * 0.14);
        this.tempo = 1.35;
        break;
      case 'kick': this.tone('square', 180, 520, 0.1, 0.25); this.noiseHit(0.08, 0.3, 3000); break;
      case 'crush': this.tone('sine', 90, 50, 0.18, 0.5); this.noiseHit(0.12, 0.35, 900); break;
      case 'penalty': this.tone('sawtooth', 200, 600, 0.4, 0.25); break;
      case 'gameover':
        [392, 330, 262, 196].forEach((f, i) => this.tone('triangle', f, f * 0.98, 0.35, 0.3, i * 0.28));
        break;
    }
  }

  // ---------- music: original 16-step loop, 4 bars ----------
  // scale degrees in A minor pentatonic-ish
  private bass = [45, 45, 57, 45, 43, 43, 55, 43, 41, 41, 53, 41, 43, 43, 55, 47];
  private lead = [
    69, -1, 72, 74, 76, -1, 74, 72, 69, -1, 67, -1, 69, -1, -1, -1,
    67, -1, 69, 72, 74, -1, 72, 69, 67, -1, 64, -1, 67, -1, -1, -1,
    65, -1, 69, 72, 77, -1, 76, 74, 72, -1, 69, -1, 72, -1, 74, -1,
    76, -1, 74, 72, 71, -1, 72, 74, 76, -1, -1, 79, 76, -1, -1, -1,
  ];

  startMusic() {
    if (!this.ctx || this.timer !== null || !this.musicOn) return;
    this.nextNote = this.ctx.currentTime + 0.05;
    this.step = 0;
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  stopMusic() {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
    this.tempo = 1;
  }

  private midi(n: number) { return 440 * Math.pow(2, (n - 69) / 12); }

  private schedule() {
    const c = this.ctx!;
    const stepDur = 0.13 / this.tempo;
    while (this.nextNote < c.currentTime + 0.12) {
      const when = this.nextNote - c.currentTime;
      const i = this.step % 64;
      const bar = Math.floor(i / 16);
      if (i % 2 === 0) {
        const b = this.bass[(bar * 4 + Math.floor((i % 16) / 4)) % 16];
        this.tone('triangle', this.midi(b), this.midi(b), stepDur * 1.8, 0.5, when, this.musicGain);
      }
      const l = this.lead[i];
      if (l > 0) this.tone('square', this.midi(l), this.midi(l), stepDur * 1.6, 0.16, when, this.musicGain);
      if (i % 4 === 2) {
        // hat
        const t = c.currentTime + when;
        const s = c.createBufferSource(); s.buffer = this.noise;
        const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
        const g = c.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
        s.connect(f); f.connect(g); g.connect(this.musicGain); s.start(t); s.stop(t + 0.06);
      }
      this.nextNote += stepDur;
      this.step++;
    }
  }
}
