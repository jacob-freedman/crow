/** The game's few sounds, made on the spot: wingbeats and footsteps, playful rather than lifelike. Other moments are felt: see haptics.ts. */

const KEY = 'crow-sound';
const VOLUME = 0.6;
/** Anything above this many hertz is softened, in every sound. */
const CEILING = 700;
interface Out {
  ctx: BaseAudioContext;
  to: AudioNode;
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

/** One padded, cartoonish footstep: a low, round note that dips as the foot lands. Left and right differ in pitch. */
function step({ ctx, to }: Out, at: number, left: boolean, gain: number) {
  const start = ctx.currentTime + at;
  const pitch = left ? 294 : 233;
  const osc = ctx.createOscillator();
  const level = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(pitch, start);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.6, start + 0.09);
  level.gain.setValueAtTime(0, start);
  level.gain.linearRampToValueAtTime(gain, start + 0.012);
  level.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
  osc.connect(level).connect(to);
  osc.start(start);
  osc.stop(start + 0.15);
}

export const sounds = {
  /** The crows coming in to land on their cities. */
  arrive: (out: Out) => wings(out, 1.6, 0.26),
  /** The crows on their way to the middle. */
  flight: (out: Out) => wings(out, 1.3, 0.3),
  /** Tiptoeing along the path to the guess, for as long as it takes to draw. */
  steps(out: Out) {
    for (let i = 0; i < 8; i++) step(out, 0.05 + i * 0.16, i % 2 === 0, 0.2);
  },
  /** The bird leaving the map for its square. */
  home: (out: Out) => wings(out, 0.8, 0.24, 8),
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
