/** Every sound in the game, made on the spot: soft wooden notes, wing flutters, and a small voice for each bird. */
import type { BirdId } from './birds.ts';

const KEY = 'crow-sound';
const VOLUME = 0.7;
/** One bright, open scale, so any sounds that overlap still agree. */
const C4 = 261.63;
const note = (steps: number) => C4 * 2 ** (steps / 12);
const SCALE = [0, 4, 7, 12, 16].map(note);

interface Out {
  ctx: BaseAudioContext;
  to: AudioNode;
}

interface Tone {
  at?: number;
  /** Seconds until it has faded away. */
  length: number;
  gain: number;
  type?: OscillatorType;
  /** Pitch to slide to by the end. */
  slide?: number;
  /** Seconds to reach full volume. */
  attack?: number;
  /** Wobble in pitch: how many times a second, and by how many hertz. */
  wobble?: [rate: number, depth: number];
}

function tone({ ctx, to }: Out, pitch: number, { at = 0, length, gain, type = 'sine', slide, attack = 0.006, wobble }: Tone) {
  const start = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const level = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(pitch, start);
  if (slide) osc.frequency.exponentialRampToValueAtTime(slide, start + length);
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(gain, start + attack);
  level.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(level).connect(to);
  if (wobble) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = wobble[0];
    depth.gain.value = wobble[1];
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + length);
  }
  osc.start(start);
  osc.stop(start + length + 0.02);
}

/** A note on a wooden bar, like a marimba: a round body and a quick bright tap. */
function wood(out: Out, pitch: number, at = 0, gain = 0.3, length = 0.5) {
  tone(out, pitch, { at, length, gain });
  tone(out, pitch * 4, { at, length: length * 0.18, gain: gain * 0.28 });
}

/** A short breath of filtered noise. */
function puff({ ctx, to }: Out, at: number, length: number, gain: number, pitch: number) {
  const start = ctx.currentTime + at;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = pitch;
  filter.Q.value = 0.9;
  const level = ctx.createGain();
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(gain, start + length * 0.35);
  level.gain.linearRampToValueAtTime(0, start + length);
  source.connect(filter).connect(level).connect(to);
  source.start(start);
}

/** Wingbeats, a little quieter toward the end. */
function wings(out: Out, seconds: number, gain: number, rate = 9) {
  const beats = Math.floor(seconds * rate);
  for (let i = 0; i < beats; i++) puff(out, i / rate, 0.75 / rate, gain * (1 - (0.5 * i) / beats), 620 + (i % 2) * 160);
}

/** Better birds get more notes, climbing higher. The pigeon's sink instead. */
const songs: Record<BirdId, (out: Out) => void> = {
  pigeon(out) {
    tone(out, 349, { length: 0.34, gain: 0.2, slide: 294, attack: 0.05, wobble: [22, 9] });
    tone(out, 311, { at: 0.36, length: 0.6, gain: 0.2, slide: 220, attack: 0.05, wobble: [22, 9] });
  },
  turkey(out) {
    for (let i = 0; i < 7; i++) tone(out, 520 - i * 26, { at: i * 0.062, length: 0.075, gain: 0.13, type: 'triangle', slide: 380 - i * 18 });
    wood(out, SCALE[0]!, 0.5, 0.26);
  },
  cardinal(out) {
    for (const at of [0, 0.2]) tone(out, 2500, { at, length: 0.17, gain: 0.07, slide: 1500, attack: 0.02 });
    wood(out, SCALE[0]!, 0.38);
    wood(out, SCALE[2]!, 0.5);
  },
  bluejay(out) {
    for (const at of [0, 0.13, 0.26]) tone(out, 1700, { at, length: 0.11, gain: 0.07, slide: 2300, attack: 0.02 });
    [0, 1, 2].forEach((n, i) => wood(out, SCALE[n]!, 0.38 + i * 0.1));
    wood(out, SCALE[3]!, 0.68, 0.32, 0.7);
  },
  eagle(out) {
    SCALE.forEach((pitch, i) => wood(out, pitch, i * 0.09));
    [2, 3, 4].forEach((n) => wood(out, SCALE[n]!, 0.55, 0.2, 1.3));
    [24, 28, 31, 36].forEach((n, i) => tone(out, note(n), { at: 0.6 + i * 0.07, length: 0.7, gain: 0.05 }));
  },
};

export const sounds = {
  /** Go, Start and the like. */
  press: (out: Out) => wood(out, SCALE[2]!, 0, 0.2, 0.25),
  choose: (out: Out) => wood(out, SCALE[3]!, 0, 0.13, 0.16),
  /** Each crow touching down on its city. */
  crow0: (out: Out) => wood(out, SCALE[0]!, 0, 0.22, 0.35),
  crow1: (out: Out) => wood(out, SCALE[2]!, 0, 0.22, 0.35),
  /** The crows on their way to the middle. */
  flight: (out: Out) => wings(out, 1.3, 0.5),
  /** The flag going into the ground. */
  flag(out: Out) {
    tone(out, 170, { length: 0.16, gain: 0.34, slide: 85 });
    puff(out, 0, 0.05, 0.14, 1800);
  },
  /** The dashes being laid. It rises evenly whatever the result, so it gives nothing away. */
  trace(out: Out) {
    for (let i = 0; i < 11; i++) tone(out, 620 + i * 34, { at: i * 0.12, length: 0.07, gain: 0.13 });
  },
  rare(out: Out) {
    [24, 28, 31, 36, 40].forEach((n, i) => tone(out, note(n), { at: 0.9 + i * 0.08, length: 0.6, gain: 0.07 }));
  },
  /** The bird leaving the map for its square, and settling there. */
  home: (out: Out) => wings(out, 0.8, 0.42, 11),
  perch: (out: Out) => wood(out, SCALE[1]!, 0, 0.2, 0.22),
  /** Each of the last few seconds. */
  tick: (out: Out) => wood(out, 880, 0, 0.09, 0.09),
  timeUp(out: Out) {
    wood(out, note(3), 0, 0.28, 0.5);
    wood(out, note(-4), 0.2, 0.28, 0.8);
  },
  /** The results bar passing each bird. */
  pass0: (out: Out) => wood(out, SCALE[0]!, 0, 0.24, 0.35),
  pass1: (out: Out) => wood(out, SCALE[1]!, 0, 0.24, 0.35),
  pass2: (out: Out) => wood(out, SCALE[2]!, 0, 0.24, 0.35),
  pass3: (out: Out) => wood(out, SCALE[3]!, 0, 0.24, 0.35),
  pass4: (out: Out) => wood(out, SCALE[4]!, 0, 0.24, 0.35),
  copied(out: Out) {
    wood(out, SCALE[2]!, 0, 0.2, 0.25);
    wood(out, SCALE[3]!, 0.09, 0.2, 0.35);
  },
  ...songs,
} satisfies Record<string, (out: Out) => void>;

export type Sound = keyof typeof sounds;

let on = true;
try {
  on = localStorage.getItem(KEY) !== 'off';
} catch {
  // Blocked storage: sound starts on, and the button still works until the page closes.
}

let ctx: AudioContext | undefined;
let master: GainNode | undefined;
let wokenAt = -Infinity;
/** What is playing for the reveal, so a skipped flight falls silent. */
let scene: GainNode | undefined;

/** Browsers allow sound only after a tap or key press, and phones pause it whenever the page is left. */
function wake() {
  if (!on || ctx?.state === 'running') return;
  if (!ctx) {
    // Lets the player's own music carry on, and follows the iPhone's silent switch.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'ambient';
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = VOLUME;
    master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
  }
  wokenAt = performance.now();
  void ctx.resume().catch(() => {});
}
for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(type, wake, { capture: true, passive: true });

/** Plays a sound. One that belongs to a reveal can be cut short with hush. */
export function play(name: Sound, inScene = false) {
  // While asleep, sounds would pile up and all play at once on waking.
  if (!on || !ctx || !master || document.hidden || (ctx.state !== 'running' && performance.now() - wokenAt > 400)) return;
  let to: AudioNode = master;
  if (inScene) {
    if (!scene) {
      scene = ctx.createGain();
      scene.connect(master);
    }
    to = scene;
  }
  sounds[name]({ ctx, to });
}

/** Fades out whatever is left of a reveal. */
export function hush() {
  if (!ctx || !scene) return;
  scene.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
  const old = scene;
  setTimeout(() => old.disconnect(), 300);
  scene = undefined;
}

export const soundIsOn = () => on;

export function setSound(value: boolean) {
  on = value;
  try {
    localStorage.setItem(KEY, value ? 'on' : 'off');
  } catch {
    // It still applies until the page is closed.
  }
  if (value) wake();
  if (ctx && master) master.gain.setTargetAtTime(value ? VOLUME : 0, ctx.currentTime, 0.02);
}
