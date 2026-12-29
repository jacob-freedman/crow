/** Every sound in the game, made on the spot: low, rounded notes and soft wingbeats. Nothing bright or sharp. */
import type { BirdId } from './birds.ts';

const KEY = 'crow-sound';
const VOLUME = 0.6;
/** Anything above this many hertz is softened, in every sound. */
const CEILING = 700;
/** One open chord, low but still within what a phone's speaker can play, so any sounds that overlap agree. */
const F3 = 174.61;
const note = (steps: number) => F3 * 2 ** (steps / 12);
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
}

function tone({ ctx, to }: Out, pitch: number, { at = 0, length, gain, type = 'sine', slide, attack = 0.02 }: Tone) {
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
  osc.start(start);
  osc.stop(start + length + 0.02);
}

/** A round, muffled note, like a felt mallet. The faint octave above helps small speakers carry it. */
function soft(out: Out, pitch: number, at = 0, gain = 0.3, length = 0.6) {
  tone(out, pitch, { at, length, gain });
  tone(out, pitch * 2, { at, length: length * 0.5, gain: gain * 0.18 });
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
  filter.type = 'lowpass';
  filter.frequency.value = pitch;
  const level = ctx.createGain();
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(gain, start + length * 0.35);
  level.gain.linearRampToValueAtTime(0, start + length);
  source.connect(filter).connect(level).connect(to);
  source.start(start);
}

/** Wingbeats: slow, airy, and fading as they go. */
function wings(out: Out, seconds: number, gain: number, rate = 7) {
  const beats = Math.floor(seconds * rate);
  for (let i = 0; i < beats; i++) puff(out, i / rate, 0.85 / rate, gain * (1 - (0.6 * i) / beats), 300 + (i % 2) * 60);
}

/** Better birds get more notes, climbing higher. The pigeon's sink instead. */
const songs: Record<BirdId, (out: Out) => void> = {
  pigeon(out) {
    soft(out, note(0), 0, 0.24, 0.5);
    soft(out, note(-3), 0.26, 0.24, 0.9);
  },
  turkey: (out) => soft(out, SCALE[0]!, 0, 0.28, 0.9),
  cardinal(out) {
    soft(out, SCALE[0]!, 0, 0.26);
    soft(out, SCALE[1]!, 0.16, 0.26, 0.9);
  },
  bluejay(out) {
    [0, 1, 2].forEach((n, i) => soft(out, SCALE[n]!, i * 0.15, 0.25, i === 2 ? 1.1 : 0.6));
  },
  eagle(out) {
    [0, 1, 2, 3].forEach((n, i) => soft(out, SCALE[n]!, i * 0.14, 0.24, 0.8));
    [0, 2, 3].forEach((n) => soft(out, SCALE[n]!, 0.62, 0.14, 1.7));
  },
};

export const sounds = {
  /** Go, Start and the like. */
  press: (out: Out) => soft(out, SCALE[0]!, 0, 0.16, 0.22),
  choose: (out: Out) => soft(out, SCALE[2]!, 0, 0.1, 0.18),
  /** Each crow touching down on its city. */
  crow0: (out: Out) => soft(out, SCALE[0]!, 0, 0.15, 0.4),
  crow1: (out: Out) => soft(out, SCALE[2]!, 0, 0.13, 0.4),
  /** The crows on their way to the middle. */
  flight: (out: Out) => wings(out, 1.3, 0.3),
  /** The flag going into the ground. */
  flag: (out: Out) => tone(out, 150, { length: 0.22, gain: 0.3, slide: 90 }),
  /** The dashes being laid: a slow, quiet pulse. It never changes, so it gives nothing away. */
  trace(out: Out) {
    for (let i = 0; i < 6; i++) soft(out, SCALE[0]!, i * 0.22, 0.07, 0.16);
  },
  /** A warm low chord under the bird's own notes. */
  rare: (out: Out) => [-5, 4, 7].forEach((n, i) => soft(out, note(n), 0.75 + i * 0.12, 0.14, 1.6)),
  /** The bird leaving the map for its square, and settling there. */
  home: (out: Out) => wings(out, 0.8, 0.24, 8),
  perch: (out: Out) => soft(out, SCALE[0]!, 0, 0.14, 0.25),
  /** Each of the last few seconds. */
  tick: (out: Out) => soft(out, note(-5), 0, 0.17, 0.13),
  timeUp(out: Out) {
    soft(out, note(0), 0, 0.24, 0.5);
    soft(out, note(-5), 0.24, 0.26, 1);
  },
  /** The results bar passing each bird. */
  pass0: (out: Out) => soft(out, SCALE[0]!, 0, 0.18, 0.4),
  pass1: (out: Out) => soft(out, SCALE[1]!, 0, 0.18, 0.4),
  pass2: (out: Out) => soft(out, SCALE[2]!, 0, 0.17, 0.4),
  pass3: (out: Out) => soft(out, SCALE[3]!, 0, 0.15, 0.4),
  pass4: (out: Out) => soft(out, SCALE[4]!, 0, 0.13, 0.4),
  copied(out: Out) {
    soft(out, SCALE[0]!, 0, 0.16, 0.3);
    soft(out, SCALE[2]!, 0.12, 0.15, 0.45);
  },
  ...songs,
} satisfies Record<string, (out: Out) => void>;

export type Sound = keyof typeof sounds;

/** The volume control that every sound passes through, followed by the softening filter. */
export function mix(ctx: BaseAudioContext): GainNode {
  const volume = ctx.createGain();
  const soften = ctx.createBiquadFilter();
  volume.gain.value = VOLUME;
  soften.type = 'lowpass';
  soften.frequency.value = CEILING;
  soften.Q.value = 0.5;
  volume.connect(soften).connect(ctx.destination);
  return volume;
}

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
    master = mix(ctx);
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
