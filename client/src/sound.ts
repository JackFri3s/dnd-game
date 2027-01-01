import type { Ambience, Music, Playing } from '../../shared/protocol.ts';
import { DICE, EXTRAS, FELT, KNOCKS, LITTLE_EVERY, littleSound, MOMENTS, MUSIC, PLACES, Pile, type Moment, type Scene } from './sounds.ts';

// Sound for the Main Screen (and the DM's device, if they want): recordings of places, small sounds now and then, music and dice
// (which ones and when: sounds.ts). Two players a layer, so one recording fades into the next.
// Browsers only allow sound after a tap or a key (see TableSound.tsx).

/** A moment of silence, to let a player start inside a tap: phones then allow it later on too. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
/** Looking again when a recording didn't arrive (ms). */
const RETRY = 30_000;
/** Playing along with the Main Screen: how long to wait for its next recording before playing this one again (s). */
const ALONG_WAIT = 60;

/** A short sound is never twice the same: a little higher or lower, louder or softer, longer or shorter. */
const vary = () => ({ rate: 0.93 + Math.random() * 0.14, volume: 0.85 + Math.random() * 0.3, length: 0.85 + Math.random() * 0.15 });

/** How much louder than recorded the dice are: about 5 dB over the battle music. */
const DICE_LOUD = 2.1;

const fetchSound = async (file: string) => {
  const res = await fetch(`/api/sound/${file}`);
  if (!res.ok) throw new Error(`sound ${res.status}`);
  return res.blob();
};

/** One layer of sound (the place, a fire, the music): plays one recording after another, faded together. */
class Layer {
  private sides: { el: HTMLAudioElement; gain: GainNode; url: string; open: boolean }[];
  private side = 0;
  /** Goes up with every change, so what was still on its way for the last one is dropped. */
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The recording it plays, or played last (none: told to be quiet). */
  file: string | undefined;
  /** Paused: what is on waits where it is. */
  private held = false;

  constructor(
    private ctx: AudioContext,
    out: AudioNode,
    private onFile: () => void,
  ) {
    this.sides = [0, 1].map(() => {
      const el = new Audio();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(gain).connect(out);
      return { el, gain, url: '', open: false };
    });
  }

  /** Inside a tap, until it worked once. */
  unlock() {
    for (const s of this.sides) {
      if (s.open || s.url) continue;
      s.el.src = SILENCE;
      s.el.play().then(
        () => (s.open = true),
        () => {},
      );
    }
  }

  hold(held: boolean) {
    if (held === this.held) return;
    this.held = held;
    const { el, url } = this.sides[this.side];
    if (held) el.pause();
    else if (url && !el.ended) el.play().catch(() => {});
  }

  private setFile(file: string | undefined) {
    this.file = file;
    this.onFile();
  }

  private fadeOut(s: (typeof this.sides)[number], fade: number) {
    s.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    s.gain.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
    s.el.ontimeupdate = s.el.onended = null;
    const { url } = s;
    setTimeout(() => {
      // (unless it plays something new by now)
      if (s.url !== url) return;
      s.el.pause();
      if (url) URL.revokeObjectURL(url);
      s.url = '';
    }, fade * 1500);
  }

  /** Plays what `next` names, and again when that ends: right over its end, or after `rest` seconds. */
  async play(next: () => string | undefined, fade: number, rest: () => number = () => 0) {
    clearTimeout(this.timer);
    const turn = ++this.turn;
    const file = next();
    this.setFile(file);
    let blob: Blob | null = null;
    try {
      blob = file ? await fetchSound(file) : null;
    } catch {
      if (turn === this.turn) this.timer = setTimeout(() => void this.play(next, fade, rest), RETRY);
    }
    if (turn !== this.turn) return;
    this.fadeOut(this.sides[this.side], fade);
    if (!blob) return;
    this.side = 1 - this.side;
    const s = this.sides[this.side];
    if (s.url) URL.revokeObjectURL(s.url);
    s.el.src = s.url = URL.createObjectURL(blob);
    s.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    s.gain.gain.value = 0;
    s.gain.gain.setTargetAtTime(1, this.ctx.currentTime, fade / 3);
    if (!this.held) s.el.play().catch(() => {});
    const pause = rest();
    const go = () => {
      s.el.ontimeupdate = s.el.onended = null;
      if (pause) this.timer = setTimeout(() => void this.play(next, fade, rest), pause * 1000);
      else void this.play(next, fade, rest);
    };
    s.el.onended = go;
    // (a little early, so the download and the fade fit before its end)
    if (!pause) s.el.ontimeupdate = () => s.el.duration - s.el.currentTime < fade + 4 && go();
  }

  stop(fade: number) {
    clearTimeout(this.timer);
    this.turn++;
    this.setFile(undefined);
    for (const s of this.sides) if (s.url) this.fadeOut(s, fade);
  }
}

/** The quiet between two pieces of music (s): about five seconds unless the DM says otherwise. */
const GAPS = { none: () => 0, short: () => 4 + Math.random() * 2, long: () => 18 + Math.random() * 4 };

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private small!: GainNode;
  private places!: GainNode;
  private songs!: GainNode;
  private knocks!: GainNode;
  private place!: Layer;
  private extra!: Layer;
  private music!: Layer;
  private scene: Scene | null = null;
  /** What the Main Screen plays, on a device that plays along with it (null: this device picks). */
  private along: Playing | null = null;
  /** Started from a tap, and not stopped since. */
  private on = false;
  /** Told whenever a layer goes to another recording (see TableSound.tsx). */
  onChange: (() => void) | null = null;
  private piles = new Map<string, Pile>();
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  get running() {
    return this.on && this.ctx?.state === 'running';
  }

  get playing(): Playing {
    return { place: this.place?.file, extra: this.extra?.file, music: this.music?.file };
  }

  /** Call from a tap: browsers only allow sound after one. */
  async start() {
    this.on = true;
    if (!this.ctx) {
      if (!window.AudioContext) return;
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
      // Dice go past all that: the compressor would press a short knock down into the music. Made
      // louder, with their tips rounded off so that nothing cracks.
      this.knocks = ctx.createGain();
      this.knocks.gain.value = 0;
      const round = ctx.createWaveShaper();
      round.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 2.6) * 0.86);
      this.knocks.connect(round).connect(ctx.destination);
      const bus = (volume: number) => {
        const g = ctx.createGain();
        g.gain.value = volume;
        g.connect(this.master);
        return g;
      };
      this.places = bus(1.1);
      this.songs = bus(0.75);
      this.small = bus(1);
      const changed = () => this.onChange?.();
      this.place = new Layer(ctx, this.places, changed);
      this.extra = new Layer(ctx, this.places, changed);
      this.music = new Layer(ctx, this.songs, changed);
    }
    for (const l of [this.place, this.extra, this.music]) l.unlock();
    await this.ctx.resume();
  }

  stop() {
    this.on = false;
    if (!this.ctx) return;
    this.scene = this.along = null;
    clearTimeout(this.timer);
    for (const l of [this.place, this.extra, this.music]) l.stop(0.3);
    void this.ctx.suspend();
  }

  /** What to play. `along`: exactly these recordings, the ones the Main Screen plays. */
  set(scene: Scene, along: Playing | null = null) {
    if (!this.ctx) return;
    const old = this.scene;
    this.scene = scene;
    this.along = along;
    const level = (node: GainNode, to: number) => node.gain.setTargetAtTime(to, this.ctx!.currentTime, 0.3);
    level(this.master, scene.volume);
    level(this.knocks, scene.volume * scene.diceVolume * DICE_LOUD);
    level(this.places, 1.1 * scene.placeVolume * (scene.hush ? 0.4 : 1));
    level(this.songs, 0.75 * scene.musicVolume);
    level(this.small, scene.effectsVolume);
    this.music.hold(scene.paused);
    // (what the DM just asked for: only a change counts, not what was asked before this screen began)
    if (old && scene.cue && scene.cue.n !== old.cue?.n) void this.once(scene.cue.file, 0.9, 0, this.small, 8);
    if (scene.dice && !old?.dice) for (const file of DICE) void this.load(file);
    if (scene.ambience !== old?.ambience) this.setLittle(scene.ambience);
    if (along) return this.playAlong(along, scene.music === 'battle' ? 1.5 : 3);
    // A new place, or somewhere else in it: another recording from the pile.
    if (scene.ambience !== old?.ambience || scene.visit !== old.visit) this.setPlace(scene.ambience);
    if (scene.music !== old?.music) this.setMusic(scene.music);
    else if (old && scene.skip !== old.skip) this.setMusic(scene.music);
    if (old && scene.ambience === old.ambience && scene.visit === old.visit && scene.reroll !== old.reroll) this.setPlace(scene.ambience);
    const { song } = scene;
    if (old && song && song.n !== old.song?.n) this.startWith(song.file);
  }

  /** The Main Screen's recordings: a layer changes when the Main Screen's does. */
  private playAlong(along: Playing, musicFade: number) {
    for (const l of ['place', 'extra', 'music'] as const) {
      if (this[l].file === along[l]) continue;
      if (!along[l]) this[l].stop(2);
      // (once the Main Screen is gone, this device goes on with its own pick)
      else void this[l].play(() => (this.along ? this.along[l] : this.own(l)), l === 'music' ? musicFade : 3, () => (this.along ? ALONG_WAIT : 0));
    }
  }

  /** This device's own pick for a layer, for the scene as it is now. */
  private own(layer: keyof Playing) {
    const { ambience, music } = this.scene!;
    if (layer === 'music') return music === 'off' ? undefined : this.pick(`music ${music}`, MUSIC[music]);
    return this.pick(`${layer} ${ambience}`, (layer === 'place' ? PLACES : EXTRAS)[ambience]);
  }

  private pick(key: string, files: readonly string[] = []) {
    let pile = this.piles.get(key);
    if (!pile) this.piles.set(key, (pile = new Pile(files)));
    return pile.next();
  }

  private setPlace(a: Ambience) {
    if (a === 'none') {
      this.place.stop(2);
      this.extra.stop(2);
      return;
    }
    void this.place.play(() => this.own('place'), 3);
    if (EXTRAS[a]) void this.extra.play(() => this.own('extra'), 3);
    else this.extra.stop(2);
  }

  /** Small sounds now and then, by the clock (see littleSound). */
  private setLittle(a: Ambience) {
    clearTimeout(this.timer);
    const wait = (stretch: number) => {
      const next = littleSound(a, stretch);
      if (!next) return;
      const ms = stretch * LITTLE_EVERY + next.after - Date.now();
      if (ms < 0) return wait(stretch + 1);
      this.timer = setTimeout(() => {
        if (!document.hidden) void this.once(next.file, next.volume, next.pan);
        wait(stretch + 1);
      }, ms);
    };
    wait(Math.floor(Date.now() / LITTLE_EVERY));
  }

  private setMusic(m: Music) {
    if (m === 'off') return this.music.stop(2);
    void this.music.play(() => this.own('music'), m === 'battle' ? 1.5 : 3, this.rest);
  }

  /** A fight's music goes on without a break; elsewhere a little quiet between two pieces. */
  private rest = () => (!this.scene || this.scene.music === 'battle' ? 0 : GAPS[this.scene.gap]());

  /** This piece now, then on with the music of the place. */
  private startWith(file: string, fade = 1.5) {
    let played = false;
    void this.music.play(
      () => {
        if (played) return this.own('music');
        played = true;
        return file;
      },
      fade,
      this.rest,
    );
  }

  /** The end of a fight: a short piece, then on with the music of the place. */
  moment(kind: Moment) {
    if (!this.ctx || !this.running || !this.scene || this.scene.music === 'off' || this.along) return;
    const file = this.pick(`moment ${kind}`, MOMENTS[kind]);
    if (file) this.startWith(file);
  }

  /** Something lands in a fight: a few seconds of it, no more. */
  blow(file: string, volume: number) {
    if (this.ctx && this.running && this.scene) void this.once(file, volume, 0, this.small, 4);
  }

  /** One short sound, once: how loud, and from the left (−1) or the right (1). */
  private async once(file: string, volume: number, pan: number, out: AudioNode = this.small, most?: number) {
    const ctx = this.ctx!;
    const buffer = await this.load(file);
    if (!buffer || !this.running) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const v = vary();
    src.playbackRate.value = v.rate;
    const gain = ctx.createGain();
    gain.gain.value = volume * v.volume;
    const side = ctx.createStereoPanner();
    side.pan.value = pan;
    src.connect(gain).connect(side).connect(out);
    src.start();
    // (cut to a few seconds where asked, and always faded out a little before its own end)
    const ends = ctx.currentTime + Math.min(most ?? Infinity, buffer.duration / v.rate) * v.length;
    gain.gain.setTargetAtTime(0, ends - Math.min(1, (ends - ctx.currentTime) * 0.25), 0.15);
    src.stop(ends + 0.3);
  }

  private async load(file: string): Promise<AudioBuffer | null> {
    let load = this.buffers.get(file);
    if (!load) {
      load = fetchSound(file).then(async (b) => this.ctx!.decodeAudioData(await b.arrayBuffer()));
      this.buffers.set(file, load);
      load.catch(() => this.buffers.delete(file));
    }
    return load.catch(() => null);
  }

  /** Dice clatter somewhere (a screen that doesn't throw them itself): a throw or two, more for a handful. */
  dice(count = 1) {
    if (!count || !this.ctx || !this.running || !this.scene?.dice) return;
    for (let d = 0; d < Math.min(3, Math.ceil(count / 2)); d++) {
      const file = this.pick('dice', DICE);
      if (file) setTimeout(() => void this.once(file, 1 - d * 0.2, Math.random() - 0.5, this.knocks), d * 90);
    }
  }

  /** Dice thrown on this screen: a knock for every hit, as hard and where it is seen (`at` in ms from now). `felt`: a natural 20 or 1, and when it shows. */
  roll(hits: { at: number; hard: number; across: number; small: boolean }[], felt: { kind: keyof typeof FELT; at: number } | null) {
    if (!this.ctx || !this.running || !this.scene?.dice) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    // (a handful is a rattle, not a hundred knocks: none closer together than an ear can tell, unless it's harder)
    const heard: typeof hits = [];
    for (const h of [...hits].sort((a, b) => a.at - b.at)) {
      const last = heard[heard.length - 1];
      if (last && h.at - last.at < 22) {
        if (h.hard > last.hard) heard[heard.length - 1] = h;
      } else heard.push(h);
    }
    for (const h of heard) {
      const [file, from, long] = KNOCKS[Math.floor(Math.random() * KNOCKS.length)];
      const loud = 0.3 + 0.7 * Math.sqrt(h.hard);
      const v = vary();
      const rate = (h.small ? 1.12 : 0.92) * v.rate;
      const pan = (h.across - 0.5) * 1.2;
      void this.load(file).then((recorded) => {
        if (!this.running) return;
        const [buffer, begin] = recorded ? [recorded, from] : [this.madeUp(), 0];
        this.knock(buffer, t0 + h.at / 1000, loud * v.volume, rate, pan, begin, long * v.length);
        // (the table under it: the same knock, deep)
        if (h.hard > 0.25) this.knock(buffer, t0 + h.at / 1000, loud * v.volume * 0.9, rate * 0.4, pan, begin, long * v.length, true);
      });
    }
    if (!felt) return;
    const { file, volume, rate } = FELT[felt.kind];
    void this.load(file).then((buffer) => buffer && this.running && this.knock(buffer, t0 + felt.at / 1000, volume, rate, 0, 0, 1.6));
  }

  /** A knock without a recording, for a browser that can't load or read them: a short burst with some wood in it. */
  private madeUp() {
    const { sampleRate } = this.ctx!;
    const buffer = this.ctx!.createBuffer(1, Math.round(sampleRate * 0.13), sampleRate);
    buffer.getChannelData(0).forEach((_, i, data) => {
      const t = i / sampleRate;
      data[i] = Math.exp(-t * 90) * (0.5 * (Math.random() * 2 - 1) + 0.5 * Math.sin(t * 7200));
    });
    return buffer;
  }

  /** A piece of a recording at an exact moment. */
  private knock(buffer: AudioBuffer, at: number, volume: number, rate: number, pan: number, from: number, long: number, deep = false) {
    const ctx = this.ctx!;
    const start = Math.max(ctx.currentTime, at);
    if (start - at > 0.25) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.setTargetAtTime(0, start + (long / rate) * 0.75, (long / rate) * 0.1);
    const side = ctx.createStereoPanner();
    side.pan.value = pan;
    let out: AudioNode = src.connect(gain);
    if (deep) {
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 420;
      out = out.connect(low);
    }
    out.connect(side).connect(this.knocks);
    src.start(start, from, long);
  }
}

export const sound = new SoundEngine();
