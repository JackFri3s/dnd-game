import type { Ambience, Music, RoomState, SoundSettings } from '../../shared/protocol.ts';

// Sound for the Main Screen: the sounds of a place, music and dice, all made on the spot
// with the Web Audio API (no sound files to download or license). Browsers only allow
// sound after a tap on the page, so the Main Screen shows a "Sound on" button.

export const AMBIENCES: { id: Ambience; label: string }[] = [
  { id: 'village', label: 'Village (birds, a breeze)' },
  { id: 'forest', label: 'Forest' },
  { id: 'tavern', label: 'Tavern (voices, a fire)' },
  { id: 'cave', label: 'Cave (dripping water)' },
  { id: 'night', label: 'Night (crickets)' },
  { id: 'rain', label: 'Rain' },
  { id: 'storm', label: 'Storm' },
  { id: 'sea', label: 'Sea' },
  { id: 'none', label: 'Silence' },
];

export const MUSICS: { id: Music; label: string }[] = [
  { id: 'calm', label: 'Calm' },
  { id: 'mystery', label: 'Mystery' },
  { id: 'tense', label: 'Tense' },
  { id: 'battle', label: 'Battle' },
  { id: 'sad', label: 'Sad' },
  { id: 'off', label: 'No music' },
];

export const SOUND_DEFAULTS: Required<SoundSettings> = { ambience: 'auto', music: 'auto', volume: 0.6, dice: true };

/** What plays: the DM's choice, or picked from where the party is, the time, the weather and any fight. */
export function soundScene(state: RoomState): { ambience: Ambience; music: Music; volume: number; dice: boolean } {
  const s = { ...SOUND_DEFAULTS, ...(state.settings.sound ?? {}) };
  const place = state.place;
  const night = state.settings.time === 'night';
  const indoors = place?.kind === 'building' || place?.kind === 'cave' || place?.kind === 'dungeon';
  let ambience: Ambience;
  if (s.ambience !== 'auto') ambience = s.ambience;
  else if (place?.kind === 'cave' || place?.kind === 'dungeon') ambience = 'cave';
  else if (place?.kind === 'building') ambience = /inn|tavern|alehouse|pub/i.test(place.name) ? 'tavern' : 'none';
  else if (!indoors && state.settings.weather === 'rain') ambience = 'rain';
  else if (night) ambience = 'night';
  else ambience = place?.kind === 'land' ? 'forest' : 'village';
  let music: Music;
  if (s.music !== 'auto') music = s.music;
  else if (state.combat) music = 'battle';
  else if (place?.kind === 'cave' || place?.kind === 'dungeon') music = 'mystery';
  else if (/haunted|abandoned|cursed/i.test(place?.context.mood ?? '')) music = 'tense';
  else music = 'calm';
  return { ambience, music, volume: Math.max(0, Math.min(1, s.volume)), dice: s.dice };
}

type Stop = () => void;

const SCALES: Record<Exclude<Music, 'off'>, { root: number; steps: number[]; bpm: number; density: number; wave: OscillatorType; drums: boolean; bass: boolean }> = {
  calm: { root: 60, steps: [0, 2, 4, 7, 9], bpm: 72, density: 0.55, wave: 'triangle', drums: false, bass: false },
  mystery: { root: 57, steps: [0, 2, 3, 5, 7, 8, 11], bpm: 56, density: 0.3, wave: 'sine', drums: false, bass: true },
  tense: { root: 50, steps: [0, 1, 3, 5, 6, 8, 10], bpm: 92, density: 0.4, wave: 'sawtooth', drums: false, bass: true },
  battle: { root: 52, steps: [0, 1, 3, 5, 7, 8, 10], bpm: 128, density: 0.7, wave: 'sawtooth', drums: true, bass: true },
  sad: { root: 57, steps: [0, 2, 3, 5, 7, 8, 10], bpm: 50, density: 0.35, wave: 'sine', drums: false, bass: false },
};
const CHORDS: Record<Exclude<Music, 'off'>, number[][]> = {
  calm: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [9, 12, 16]],
  mystery: [[0, 3, 7], [8, 12, 15], [5, 8, 12], [7, 11, 14]],
  tense: [[0, 3, 6], [1, 5, 8], [0, 3, 7], [10, 13, 17]],
  battle: [[0, 3, 7], [1, 5, 8], [10, 14, 17], [8, 12, 15]],
  sad: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]],
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private ambBus!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private echo!: DelayNode;
  private ambience: Ambience | null = null;
  private music: Music | null = null;
  private stops: Stop[] = [];
  private musicStop: Stop | null = null;
  private diceOn = true;

  get running() {
    return this.ctx?.state === 'running';
  }

  /** Call from a tap: browsers only allow sound after one. */
  async start() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.6;
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);
      this.ambBus = ctx.createGain();
      this.ambBus.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.5;
      this.musicBus.connect(this.master);
      // A little echo for caves and music.
      this.echo = ctx.createDelay(1);
      this.echo.delayTime.value = 0.32;
      const fb = ctx.createGain();
      fb.gain.value = 0.35;
      const wet = ctx.createGain();
      wet.gain.value = 0.4;
      this.echo.connect(fb).connect(this.echo);
      this.echo.connect(wet).connect(this.master);
      const len = ctx.sampleRate * 2;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    await this.ctx.resume();
  }

  stop() {
    this.setAmbience('none');
    this.setMusic('off');
    void this.ctx?.suspend();
  }

  set(scene: { ambience: Ambience; music: Music; volume: number; dice: boolean }) {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(scene.volume, this.ctx.currentTime, 0.3);
    this.diceOn = scene.dice;
    if (scene.ambience !== this.ambience) this.setAmbience(scene.ambience);
    if (scene.music !== this.music) this.setMusic(scene.music);
  }

  // ---------- building blocks ----------

  private noiseSource() {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random();
    src.start(0, Math.random() * 1.5);
    return src;
  }

  /** A steady sound: noise through a filter, gently moving. */
  private bed(type: BiquadFilterType, freq: number, gain: number, wobble = 0.2, rate = 0.07, q = 0.7): Stop {
    const ctx = this.ctx!;
    const src = this.noiseSource();
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain, ctx.currentTime, 1.5);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rate;
    const depth = ctx.createGain();
    depth.gain.value = gain * wobble;
    lfo.connect(depth).connect(g.gain);
    lfo.start();
    src.connect(filter).connect(g).connect(this.ambBus);
    return () => {
      g.gain.setTargetAtTime(0, ctx.currentTime, 0.8);
      setTimeout(() => {
        src.stop();
        lfo.stop();
        g.disconnect();
      }, 4000);
    };
  }

  /** Something that happens now and then (a bird, a drip, thunder). */
  private every(minS: number, maxS: number, play: (t: number) => void): Stop {
    let timer: ReturnType<typeof setTimeout>;
    let on = true;
    const next = () => {
      timer = setTimeout(() => {
        if (!on || !this.ctx) return;
        play(this.ctx.currentTime + 0.05);
        next();
      }, (minS + Math.random() * (maxS - minS)) * 1000);
    };
    next();
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }

  private tone(t: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine', to?: number, out: AudioNode = this.ambBus, attack = 0.01) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    return g;
  }

  private burst(t: number, freq: number, dur: number, gain: number, type: BiquadFilterType = 'bandpass', out: AudioNode = this.ambBus, q = 1) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  private bird(t: number) {
    const base = 2200 + Math.random() * 2000;
    const notes = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < notes; i++) {
      const s = t + i * (0.09 + Math.random() * 0.06);
      this.tone(s, base * (0.9 + Math.random() * 0.3), 0.08, 0.05, 'sine', base * (1.1 + Math.random() * 0.4));
    }
  }

  // ---------- places ----------

  private setAmbience(a: Ambience) {
    this.stops.forEach((s) => s());
    this.stops = [];
    this.ambience = a;
    if (!this.ctx || a === 'none') return;
    const add = (s: Stop) => this.stops.push(s);
    switch (a) {
      case 'village':
        add(this.bed('lowpass', 500, 0.05, 0.5, 0.05));
        add(this.every(2, 7, (t) => this.bird(t)));
        add(this.every(6, 14, (t) => this.burst(t, 1800, 0.05, 0.04, 'bandpass', this.ambBus, 4))); // a door, a cart
        break;
      case 'forest':
        add(this.bed('lowpass', 700, 0.08, 0.6, 0.06));
        add(this.bed('highpass', 3000, 0.012, 0.8, 0.13)); // leaves
        add(this.every(1.2, 4, (t) => this.bird(t)));
        break;
      case 'night':
        add(this.bed('lowpass', 350, 0.04, 0.4, 0.04));
        add(
          this.every(0.6, 1.8, (t) => {
            for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) this.tone(t + i * 0.06, 4400 + Math.random() * 300, 0.04, 0.02);
          }),
        );
        add(this.every(9, 20, (t) => this.tone(t, 420, 0.5, 0.03, 'sine', 380, this.ambBus, 0.1))); // an owl
        break;
      case 'tavern':
        add(this.bed('bandpass', 450, 0.09, 0.6, 0.9, 1.2)); // many voices
        add(this.bed('bandpass', 900, 0.04, 0.8, 1.7, 2));
        add(this.bed('lowpass', 200, 0.05, 0.3, 0.1)); // the fire
        add(this.every(0.1, 0.6, (t) => this.burst(t, 2500 + Math.random() * 2000, 0.02, 0.03, 'highpass'))); // crackle
        add(this.every(2, 6, (t) => this.tone(t, 2400 + Math.random() * 1500, 0.25, 0.025, 'triangle'))); // a cup
        add(this.every(7, 16, (t) => this.tone(t, 220 + Math.random() * 120, 0.35, 0.03, 'sawtooth', 180))); // laughter, of a sort
        break;
      case 'cave':
        add(this.bed('lowpass', 110, 0.12, 0.3, 0.03));
        add(
          this.every(1.5, 5, (t) => {
            const g = this.tone(t, 900 + Math.random() * 900, 0.18, 0.06, 'sine', 400);
            g.connect(this.echo);
          }),
        );
        break;
      case 'rain':
        add(this.bed('bandpass', 2500, 0.16, 0.15, 0.1, 0.4));
        add(this.bed('lowpass', 400, 0.06, 0.3, 0.05));
        add(this.every(0.05, 0.3, (t) => this.burst(t, 3000 + Math.random() * 3000, 0.03, 0.03)));
        break;
      case 'storm':
        add(this.bed('bandpass', 2000, 0.22, 0.2, 0.1, 0.4));
        add(this.bed('lowpass', 300, 0.16, 0.7, 0.08)); // wind
        add(
          this.every(12, 35, (t) => {
            this.burst(t, 120, 3.5, 0.5, 'lowpass');
            this.burst(t + 0.15, 60, 5, 0.4, 'lowpass');
          }),
        );
        break;
      case 'sea':
        add(this.bed('lowpass', 600, 0.18, 0.9, 0.12));
        add(this.bed('highpass', 2500, 0.03, 0.9, 0.12));
        add(this.every(4, 10, (t) => this.tone(t, 1500 + Math.random() * 500, 0.3, 0.02, 'sine', 1200))); // gulls, far off
        break;
    }
  }

  // ---------- music ----------

  private setMusic(m: Music) {
    this.musicStop?.();
    this.musicStop = null;
    this.music = m;
    if (!this.ctx || m === 'off') return;
    const ctx = this.ctx;
    const sc = SCALES[m];
    const chords = CHORDS[m];
    const beat = 60 / sc.bpm;
    let next = ctx.currentTime + 0.2;
    let step = 0;
    let note = 2;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = m === 'battle' ? 2600 : 1400;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.gain.setTargetAtTime(1, ctx.currentTime, 1);
    filter.connect(out).connect(this.musicBus);
    out.connect(this.echo);
    const play = () => {
      while (next < ctx.currentTime + 0.4) {
        const bar = Math.floor(step / 8) % chords.length;
        const chord = chords[bar];
        // A soft chord at the start of each bar.
        if (step % 8 === 0) for (const n of chord) this.tone(next, hz(sc.root - 12 + n), beat * 8, 0.035, 'triangle', undefined, filter, beat * 1.5);
        // A bass line.
        if (sc.bass && step % 2 === 0) this.tone(next, hz(sc.root - 24 + chord[0]), beat * (m === 'battle' ? 0.45 : 1.6), 0.08, 'triangle', undefined, filter);
        // A wandering melody, mostly by small steps.
        if (step % 2 === 0 ? Math.random() < sc.density : Math.random() < sc.density / 3) {
          note = Math.max(0, Math.min(sc.steps.length * 2 - 1, note + Math.round((Math.random() - 0.5) * 3)));
          const midi = sc.root + Math.floor(note / sc.steps.length) * 12 + sc.steps[note % sc.steps.length];
          this.tone(next, hz(midi), beat * (m === 'calm' || m === 'sad' ? 1.6 : 0.9), m === 'tense' || m === 'battle' ? 0.025 : 0.05, sc.wave, undefined, filter, 0.02);
        }
        if (sc.drums) {
          if (step % 4 === 0) this.tone(next, 150, 0.3, 0.35, 'sine', 40, this.musicBus); // drum
          if (step % 4 === 2) this.burst(next, 1800, 0.15, 0.25, 'bandpass', this.musicBus, 0.7); // snare
          if (step % 8 === 7) this.tone(next, 110, 0.25, 0.25, 'sine', 45, this.musicBus);
        } else if (m === 'tense' && step % 4 === 0) {
          this.tone(next, 70, 0.5, 0.12, 'sine', 50, this.musicBus); // a heartbeat
        }
        next += beat / 2;
        step++;
      }
    };
    const timer = setInterval(play, 100);
    play();
    this.musicStop = () => {
      clearInterval(timer);
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      setTimeout(() => out.disconnect(), 4000);
    };
  }

  // ---------- dice ----------

  /** Dice clattering on the table: a few knocks per die, slowing down. */
  dice(count = 1) {
    if (!this.ctx || !this.running || !this.diceOn) return;
    const t0 = this.ctx.currentTime + 0.02;
    for (let d = 0; d < Math.min(count, 6); d++) {
      let t = t0 + Math.random() * 0.08;
      let gap = 0.04;
      for (let i = 0; i < 5 + Math.floor(Math.random() * 3); i++) {
        this.burst(t, 2200 + Math.random() * 1800, 0.035, 0.5 * (1 - i * 0.12), 'bandpass', this.master, 3);
        this.tone(t, 900 + Math.random() * 400, 0.03, 0.06 * (1 - i * 0.12), 'square', undefined, this.master);
        t += gap;
        gap *= 1.35 + Math.random() * 0.3;
      }
    }
  }
}

export const sound = new SoundEngine();
