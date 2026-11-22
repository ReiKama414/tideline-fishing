import { clamp, damp } from '@/core/math';
import type { SfxName } from '@/game/Game';
import type { RegionDef } from '@/data/regions';
import type { Settings } from '@/persistence/schema';

/** All sound is synthesised with Web Audio, so the game ships no audio files. */

type Bus = 'ambient' | 'sfx' | 'ui';

function noiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else {
        d[i] = w;
      }
    }
    // Crossfade the ends so the loop has no click.
    const fade = Math.floor(ctx.sampleRate * 0.2);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      d[i] = d[i]! * t + d[len - fade + i]! * (1 - t);
    }
  }
  return buf;
}

export interface AudioFrame {
  windSpeed: number;
  rain: number;
  underwater: boolean;
  engine: number;
  engineOn: boolean;
  reeling: boolean;
  slipping: boolean;
  tension: number;
  night: number;
  /** 0..1 how near the thing on the dock is. */
  dread: number;
  /** Where it is, -1 left to +1 right. */
  dreadPan: number;
  /** 0..1 how close the listener is to the shore. */
  coast: number;
  paused: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private muteGain!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private underFilter!: BiquadFilterNode;
  private white!: AudioBuffer;
  private brown!: AudioBuffer;
  private waveGain!: GainNode;
  private waveFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rainGain!: GainNode;
  private engineGain!: GainNode;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private reelGain!: GainNode;
  private strainGain!: GainNode;
  private strainFilter!: BiquadFilterNode;
  private droneGain!: GainNode;
  private dronePan!: StereoPannerNode;
  private breathFilter!: BiquadFilterNode;
  private breathGain!: GainNode;
  private heartTimer = 0;
  private murmurTimer = 0;
  private clickTimer = 0;
  private birdTimer = 4;
  private creakTimer = 6;
  private wavePhase = 0;
  private ambience: RegionDef['ambience'] = 'harbor';
  private settings: Settings | null = null;

  /** Must run from a user gesture, as browsers keep the context suspended until then. */
  resume(): void {
    if (!this.ctx) this.build();
    void this.ctx?.resume();
  }

  private build(): void {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.muteGain = ctx.createGain();
    this.underFilter = ctx.createBiquadFilter();
    this.underFilter.type = 'lowpass';
    this.underFilter.frequency.value = 18000;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(this.underFilter);
    this.underFilter.connect(comp);
    comp.connect(this.muteGain);
    this.muteGain.connect(ctx.destination);
    const bus = (): GainNode => {
      const g = ctx.createGain();
      g.connect(this.master);
      return g;
    };
    this.buses = { ambient: bus(), sfx: bus(), ui: bus() };

    this.white = noiseBuffer(ctx, 3, false);
    this.brown = noiseBuffer(ctx, 5, true);

    const loop = (buffer: AudioBuffer, gain: GainNode, filter?: BiquadFilterNode): void => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      if (filter) {
        s.connect(filter);
        filter.connect(gain);
      } else {
        s.connect(gain);
      }
      gain.connect(this.buses.ambient);
      s.start();
    };

    // Surf: brown noise swelling on a slow cycle.
    this.waveGain = ctx.createGain();
    this.waveFilter = ctx.createBiquadFilter();
    this.waveFilter.type = 'lowpass';
    this.waveFilter.frequency.value = 500;
    loop(this.brown, this.waveGain, this.waveFilter);

    this.windGain = ctx.createGain();
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.8;
    loop(this.white, this.windGain, this.windFilter);

    this.rainGain = ctx.createGain();
    const rainF = ctx.createBiquadFilter();
    rainF.type = 'highpass';
    rainF.frequency.value = 2400;
    loop(this.white, this.rainGain, rainF);

    // Outboard: two detuned saws through a lowpass.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const engF = ctx.createBiquadFilter();
    engF.type = 'lowpass';
    engF.frequency.value = 520;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2.type = 'square';
    this.engineOsc.connect(engF);
    this.engineOsc2.connect(engF);
    engF.connect(this.engineGain);
    this.engineGain.connect(this.buses.sfx);
    this.engineOsc.start();
    this.engineOsc2.start();

    // Reel ratchet is made of short noise clicks; this gain is its level.
    this.reelGain = ctx.createGain();
    this.reelGain.connect(this.buses.sfx);
    this.reelGain.gain.value = 0.6;

    // Rod and line strain: a resonant whine that rises with tension.
    this.strainGain = ctx.createGain();
    this.strainGain.gain.value = 0;
    this.strainFilter = ctx.createBiquadFilter();
    this.strainFilter.type = 'bandpass';
    this.strainFilter.Q.value = 12;
    this.strainFilter.frequency.value = 500;
    const strainSrc = ctx.createBufferSource();
    strainSrc.buffer = this.white;
    strainSrc.loop = true;
    strainSrc.connect(this.strainFilter);
    this.strainFilter.connect(this.strainGain);
    this.strainGain.connect(this.buses.sfx);
    strainSrc.start();

    // Dread: two sines beating against each other, a sub tone, and a throat-like band of noise.
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    this.dronePan = ctx.createStereoPanner();
    for (const [f, type, g] of [[41.2, 'sine', 0.9], [43.65, 'sine', 0.8], [82.1, 'triangle', 0.28], [116.5, 'sine', 0.14], [123.4, 'sine', 0.14]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og);
      og.connect(this.droneGain);
      o.start();
    }
    this.droneGain.connect(this.dronePan);
    this.dronePan.connect(this.buses.ambient);
    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 0;
    this.breathFilter = ctx.createBiquadFilter();
    this.breathFilter.type = 'bandpass';
    this.breathFilter.Q.value = 7;
    this.breathFilter.frequency.value = 620;
    const breath = ctx.createBufferSource();
    breath.buffer = this.white;
    breath.loop = true;
    breath.connect(this.breathFilter);
    this.breathFilter.connect(this.breathGain);
    this.breathGain.connect(this.dronePan);
    breath.start();

    if (this.settings) this.applySettings(this.settings);
  }

  applySettings(s: Settings): void {
    this.settings = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.volumes.master, t, 0.03);
    this.muteGain.gain.setTargetAtTime(s.muted ? 0 : 1, t, 0.03);
    this.buses.ambient.gain.setTargetAtTime(s.volumes.ambient, t, 0.03);
    this.buses.sfx.gain.setTargetAtTime(s.volumes.sfx, t, 0.03);
    this.buses.ui.gain.setTargetAtTime(s.volumes.ui, t, 0.03);
  }

  setAmbience(a: RegionDef['ambience']): void {
    this.ambience = a;
  }

  /** Exposed for tests: the real output level after master, mute and bus gains. */
  debugLevels(): { master: number; muted: boolean; ambient: number; sfx: number; ui: number; running: boolean } | null {
    if (!this.ctx) return null;
    return { master: this.master.gain.value, muted: this.muteGain.gain.value < 0.5, ambient: this.buses.ambient.gain.value, sfx: this.buses.sfx.gain.value, ui: this.buses.ui.gain.value, running: this.ctx.state === 'running' };
  }

  private shot(buffer: AudioBuffer, bus: Bus, gain: number, filterType: BiquadFilterType, freqStart: number, freqEnd: number, duration: number, attack = 0.005): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freqStart, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 20), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    s.connect(f);
    f.connect(g);
    g.connect(this.buses[bus]);
    s.start(t, Math.random() * 2);
    s.stop(t + duration + 0.05);
  }

  private tone(freq: number, end: number, type: OscillatorType, bus: Bus, gain: number, duration: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(end, 20), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g);
    g.connect(this.buses[bus]);
    o.start(t);
    o.stop(t + duration + 0.05);
  }

  play(name: SfxName, gain = 1): void {
    if (!this.ctx) return;
    switch (name) {
      case 'cast-whoosh':
        this.shot(this.white, 'sfx', 0.35 * gain, 'bandpass', 2400, 500, 0.55, 0.06);
        this.shot(this.white, 'sfx', 0.08 * gain, 'highpass', 4000, 2400, 0.9, 0.2);
        break;
      case 'splash-small':
        this.shot(this.white, 'sfx', 0.32, 'lowpass', 3200, 500, 0.32);
        this.tone(420, 120, 'sine', 'sfx', 0.16, 0.14);
        break;
      case 'splash-big':
        this.shot(this.white, 'sfx', 0.6, 'lowpass', 2200, 240, 0.8);
        this.shot(this.brown, 'sfx', 0.9, 'lowpass', 800, 120, 0.9);
        break;
      case 'fish-jump':
        this.shot(this.white, 'sfx', 0.45, 'bandpass', 1500, 900, 0.5, 0.03);
        break;
      case 'bite':
        this.tone(220, 180, 'triangle', 'sfx', 0.3, 0.1);
        this.tone(330, 260, 'triangle', 'sfx', 0.3, 0.12, 0.09);
        break;
      case 'ghost-step': {
        // A wet foot on old planks: a creak, then the weight landing.
        const f = 90 + Math.random() * 40;
        this.tone(f * 2.4, f, 'sawtooth', 'sfx', 0.12, 0.34);
        this.tone(f * 3.1, f * 1.3, 'square', 'sfx', 0.03, 0.26, 0.04);
        this.shot(this.brown, 'sfx', 0.85, 'lowpass', 240, 70, 0.2, 0.01);
        break;
      }
      case 'ghost-whisper':
        this.whisper(gain);
        break;
      case 'ghost-scare':
        // Clashing saws an octave and a tritone apart, with a tearing noise on top.
        for (const f of [207, 293, 311, 415, 587, 622, 1174]) this.tone(f, f * 0.94, 'sawtooth', 'sfx', 0.13, 1.1);
        this.shot(this.white, 'sfx', 0.9, 'bandpass', 3400, 900, 0.9, 0.005);
        this.shot(this.brown, 'sfx', 1, 'lowpass', 300, 50, 1.1, 0.005);
        break;
      case 'ghost-gone':
        this.shot(this.white, 'sfx', 0.16, 'lowpass', 900, 120, 1.6, 0.3);
        break;
      case 'nibble':
        this.shot(this.white, 'sfx', 0.13, 'bandpass', 1500, 700, 0.07);
        this.tone(300, 210, 'sine', 'sfx', 0.09, 0.07);
        break;
      case 'danger':
        this.tone(62, 44, 'sine', 'sfx', 0.55, 0.26);
        break;
      case 'surge':
        this.shot(this.brown, 'sfx', 0.7, 'lowpass', 500, 160, 0.34, 0.02);
        this.tone(120, 70, 'triangle', 'sfx', 0.16, 0.24);
        break;
      case 'hookset':
        this.shot(this.white, 'sfx', 0.3, 'bandpass', 900, 3200, 0.16);
        this.tone(90, 60, 'sine', 'sfx', 0.5, 0.18);
        break;
      case 'line-snap':
        this.shot(this.white, 'sfx', 0.75, 'highpass', 1800, 6000, 0.09);
        this.tone(1800, 200, 'sawtooth', 'sfx', 0.2, 0.22);
        break;
      case 'escape':
        this.tone(330, 180, 'sine', 'sfx', 0.2, 0.4);
        break;
      case 'catch-chime':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, f, 'triangle', 'sfx', 0.2, 0.75, i * 0.1));
        break;
      case 'level-up':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, f, 'triangle', 'ui', 0.2, 0.6, i * 0.08));
        break;
      case 'quest':
        this.tone(659.25, 659.25, 'sine', 'ui', 0.2, 0.3);
        this.tone(987.77, 987.77, 'sine', 'ui', 0.2, 0.5, 0.12);
        break;
      case 'ui-click':
        this.tone(1250, 820, 'sine', 'ui', 0.1, 0.05);
        break;
      case 'ui-buy':
        this.tone(880, 880, 'triangle', 'ui', 0.18, 0.1);
        this.tone(1318.5, 1318.5, 'triangle', 'ui', 0.18, 0.2, 0.08);
        break;
      case 'ui-sell':
        for (let i = 0; i < 4; i++) this.tone(1800 + i * 120, 2200, 'square', 'ui', 0.04, 0.06, i * 0.05);
        break;
      case 'ui-deny':
        this.tone(190, 150, 'square', 'ui', 0.1, 0.16);
        break;
      case 'photo':
        this.shot(this.white, 'sfx', 0.3, 'highpass', 3000, 5000, 0.05);
        this.shot(this.white, 'sfx', 0.22, 'highpass', 3000, 5000, 0.04);
        break;
      case 'engine-start':
        this.shot(this.brown, 'sfx', 0.9, 'lowpass', 300, 900, 0.7, 0.2);
        break;
      case 'dive-in':
        this.shot(this.white, 'sfx', 0.5, 'lowpass', 1800, 200, 0.9, 0.05);
        break;
    }
  }

  /** Syllable-shaped bursts of filtered noise: speech you can almost make out. */
  private whisper(gain = 1): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const n = 5 + Math.floor(Math.random() * 6);
    let at = ctx.currentTime + 0.05;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.8 - 0.9;
    pan.connect(this.buses.sfx);
    for (let i = 0; i < n; i++) {
      const dur = 0.09 + Math.random() * 0.2;
      const s = ctx.createBufferSource();
      s.buffer = this.white;
      s.loop = true;
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.Q.value = 9;
      f1.frequency.setValueAtTime(700 + Math.random() * 1500, at);
      f1.frequency.linearRampToValueAtTime(600 + Math.random() * 1800, at + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.42 * gain, at + dur * 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      s.connect(f1);
      f1.connect(g);
      g.connect(pan);
      s.start(at, Math.random() * 2);
      s.stop(at + dur + 0.02);
      at += dur + Math.random() * 0.12;
    }
  }

  private gull(): void {
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 1300 + Math.random() * 500;
    for (let i = 0; i < n; i++) this.tone(base, base * 0.68, 'sawtooth', 'ambient', 0.014, 0.22, i * 0.26);
  }

  private creak(): void {
    const f = 110 + Math.random() * 60;
    this.tone(f, f * 1.5, 'sawtooth', 'ambient', 0.018, 0.5);
  }

  update(dt: number, a: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.wavePhase += dt;
    this.underFilter.frequency.setTargetAtTime(a.underwater ? 420 : 19000, t, 0.12);

    const swell = 0.55 + 0.45 * Math.sin(this.wavePhase * 0.72) * Math.sin(this.wavePhase * 0.31 + 1);
    const base = this.ambience === 'open' ? 0.28 : 0.2 + a.coast * 0.42;
    const paused = a.paused ? 0.4 : 1;
    this.waveGain.gain.setTargetAtTime(base * swell * paused, t, 0.25);
    this.waveFilter.frequency.setTargetAtTime(320 + swell * 620 * (0.5 + a.coast), t, 0.25);
    this.windGain.gain.setTargetAtTime(clamp(a.windSpeed / 15, 0.03, 1) * 0.11 * paused, t, 0.4);
    this.windFilter.frequency.setTargetAtTime(300 + a.windSpeed * 40 + Math.sin(this.wavePhase * 0.5) * 120, t, 0.6);
    this.rainGain.gain.setTargetAtTime(a.rain * 0.17 * paused, t, 0.5);

    const rpm = 60 + a.engine * 170;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.1);
    this.engineOsc2.frequency.setTargetAtTime(rpm * 1.51, t, 0.1);
    this.engineGain.gain.setTargetAtTime(a.engineOn && !a.paused ? 0.06 + a.engine * 0.1 : 0, t, 0.1);

    this.strainFilter.frequency.setTargetAtTime(380 + a.tension * 1100, t, 0.06);
    this.strainGain.gain.setTargetAtTime(a.paused ? 0 : clamp((a.tension - 0.35) * 0.7, 0, 0.42), t, 0.08);

    // Ratchet clicks: spaced by crank speed; a slipping drag clicks fast and high.
    if (!a.paused && (a.reeling || a.slipping)) {
      this.clickTimer -= dt;
      if (this.clickTimer <= 0) {
        this.clickTimer = a.slipping ? 0.03 : 0.052;
        this.shot(this.white, 'sfx', a.slipping ? 0.09 : 0.07, 'bandpass', a.slipping ? 5200 : 3400, 2400, 0.02, 0.002);
      }
    }

    // Everything else drains away as the dread rises, which is half of what makes it work.
    const hush = 1 - a.dread * 0.82;
    this.waveGain.gain.setTargetAtTime(base * swell * paused * hush, t, 0.25);
    this.windGain.gain.setTargetAtTime(clamp(a.windSpeed / 15, 0.03, 1) * 0.11 * paused * hush, t, 0.4);
    const d = a.paused ? a.dread * 0.3 : a.dread;
    this.droneGain.gain.setTargetAtTime(d * d * 0.5, t, 0.5);
    this.dronePan.pan.setTargetAtTime(a.dreadPan, t, 0.3);
    this.breathGain.gain.setTargetAtTime(d > 0.3 ? (0.05 + 0.05 * Math.sin(this.wavePhase * 1.7)) * d : 0, t, 0.3);
    this.breathFilter.frequency.setTargetAtTime(520 + Math.sin(this.wavePhase * 1.7) * 240, t, 0.2);

    if (a.paused || a.underwater) return;
    if (a.dread > 0.3) {
      // A heart that speeds up as it gets closer.
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        this.heartTimer = 1.35 - a.dread * 0.72;
        this.tone(58, 40, 'sine', 'sfx', 0.5 * a.dread, 0.16);
        this.tone(52, 36, 'sine', 'sfx', 0.38 * a.dread, 0.18, 0.2);
      }
      this.murmurTimer -= dt;
      if (this.murmurTimer <= 0) {
        this.murmurTimer = 5 + Math.random() * 7 - a.dread * 3;
        this.whisper(0.35 + a.dread * 0.55);
      }
    }
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 7 + Math.random() * 16;
      if (a.night < 0.5 && a.rain < 0.5 && a.dread < 0.1 && this.ambience !== 'open') this.gull();
    }
    this.creakTimer -= dt;
    if (this.creakTimer <= 0) {
      this.creakTimer = 9 + Math.random() * 14;
      if (this.ambience === 'harbor' || this.ambience === 'cove') this.creak();
    }
    void damp;
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
