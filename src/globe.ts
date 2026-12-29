/** The soft map, on a canvas: the crows' cities, the reveal, and the day's results. */
import { geoArea, geoDistance, geoInterpolate, geoOrthographic, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import type { Feature, MultiLineString, Polygon } from 'geojson';
import { feature, mesh } from 'topojson-client';
import { presimplify, simplify } from 'topojson-simplify';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { birdColors, birdSvg, crowColors, crowSvg, type BirdId } from './birds.ts';
import { mixCamera, type Camera } from './camera.ts';
import { config } from './config.ts';
import { groundAt } from './ground.ts';
import { buzz } from './haptics.ts';
import { footOnLine, isRareFind, levelFor, makeRoute, midpoint, type LatLon } from './scoring.ts';
import { hush, play as playSound } from './sound.ts';
import type { SavedGuess } from './storage.ts';
import type { PuzzleCity, PuzzleRound } from './types.ts';

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const view = config.globe;
const still = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- Shapes ----------

interface Shapes {
  world: GeoPermissibleObjects;
  lakes: GeoPermissibleObjects;
  /** Drawn while the whole route is in view. A third of the points, and it looks the same from there. */
  far: Country;
  near: Country;
}

interface Country {
  usa: GeoPermissibleObjects;
  borders: MultiLineString;
}

type UsTopology = Topology<{ nation: GeometryCollection; states: GeometryCollection }>;

const makeCountry = (us: UsTopology): Country => ({
  usa: feature(us, us.objects.nation),
  borders: mesh(us, us.objects.states, (a, b) => a !== b),
});

/**
 * The world map has no Great Lakes. These are rough on the Canadian side and run well inland on the
 * US side, where the detailed US shape is drawn over them.
 */
const LAKES = [
  [[-92.5, 46.5], [-90, 48], [-88.3, 48.6], [-87.5, 48.8], [-86.3, 48.75], [-85.9, 48], [-84.9, 47.9], [-84.7, 47.3], [-84.5, 46.4], [-87, 46], [-90.5, 46]],
  [[-88.5, 41.3], [-88.5, 45.5], [-85, 46.2], [-84.8, 45], [-85.5, 41.3]],
  [[-85, 46.2], [-83.5, 46.2], [-82.5, 46.15], [-81, 45.95], [-80.3, 45.4], [-79.8, 44.8], [-80.3, 44.5], [-81.1, 44.8], [-81.5, 45.2], [-81.3, 44.6], [-81.7, 44.1], [-81.7, 43.3], [-82.4, 43], [-84, 43], [-85, 45]],
  [[-83.6, 41.3], [-83.1, 42.05], [-82.5, 41.95], [-81.9, 42.3], [-81.2, 42.65], [-80.2, 42.6], [-79.2, 42.87], [-78.8, 42.87], [-78.8, 42.2], [-81.5, 41.1]],
  [[-79.3, 43.1], [-79.8, 43.3], [-79.4, 43.65], [-78.5, 43.9], [-77.5, 43.95], [-76.5, 44.2], [-75.9, 44.1], [-75.8, 43.2]],
];

let loading: Promise<Shapes> | undefined;

function loadShapes(): Promise<Shapes> {
  return (loading ??= Promise.all([import('world-atlas/land-110m.json'), import('us-atlas/states-10m.json')]).then(
    ([worldFile, usFile]) => {
      const world = worldFile.default as unknown as Topology<{ land: GeometryCollection }>;
      const us = usFile.default as unknown as UsTopology;
      const lakes = LAKES.map((points): Feature<Polygon> => {
        const make = (ring: number[][]): Feature<Polygon> => ({
          type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!]] },
        });
        // Winding decides which side is inside, and the inside must be the small side.
        const lake = make(points);
        return geoArea(lake) > TAU ? make([...points].reverse()) : lake;
      });
      return {
        world: feature(world, world.objects.land),
        lakes: { type: 'FeatureCollection', features: lakes },
        far: makeCountry(simplify(presimplify(us), view.farDetail) as unknown as UsTopology),
        near: makeCountry(us),
      };
    },
  ));
}

// ---------- Helpers ----------

type XY = [number, number];
const at = (p: LatLon): XY => [p.lon, p.lat];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Slow at both ends and even in between, for camera moves. */
const glide = (t: number) => t * t * (3 - 2 * t);

const images = new Map<string, HTMLImageElement>();
function svgImage(key: string, svg: () => string) {
  let image = images.get(key);
  if (!image) {
    image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(svg())}`;
    images.set(key, image);
  }
  return image;
}
const birdImage = (id: BirdId) => svgImage(id, () => birdSvg(id, 112));
const crowImage = (which: 0 | 1) => svgImage(`crow${which}`, () => crowSvg(which, 112));

/** Where a name goes: the place, the name, its color, whether a bird stands there, and how visible it is. */
type Label = [place: LatLon, text: string, color: string, hasBird: boolean, alpha?: number];

interface Feather {
  /** The spot on the ground it came from, so it moves with the map. */
  from: XY; vx: number; vy: number; strength: number; turn: number; spin: number; born: number; color: string;
}

export interface Play {
  round: PuzzleRound;
  guess: SavedGuess;
}

/** The landed bird's size on the map, in pixels. */
export const BIRD_SIZE = 46;
/** How long the best city takes to appear, in milliseconds. */
const BEST_FADE = 900;
/** The path to the guess, before the bird shows how good it was. */
const UNKNOWN = '#7b8086';
/** The path once the bird has landed. The pigeon's own gray would look like no change at all. */
const pathColor = (id: BirdId) => (id === 'pigeon' ? '#3d4853' : birdColors[id]);

/** How a map was left, so the next screen can carry on from there. */
export type Left = Pick<Globe, 'camera'> & { lines: number };

/** Spacing of the soft map's color samples, in pixels. */
const GRID = 8;

type Mode = 'scene' | 'overview' | 'play';

// ---------- Globe ----------

export class Globe {
  camera: Camera;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly projection = geoOrthographic().clipAngle(90).precision(0.5);
  private width = 1;
  private height = 1;
  private shapes: Shapes | undefined;
  private mode: Mode = 'scene';
  /** How visible the state lines are, 0 to 1. Hidden while guessing. */
  private lines = 0;
  private plays: Play[] = [];
  private current: Play | undefined;
  private startedAt = 0;
  private startCamera: Camera;
  /** The view while the crows fly. It leaves the guess out, so a wild miss isn't given away. */
  private opening: Camera | undefined;
  private whole: Camera | undefined;
  private close: Camera | undefined;
  private showing: 'whole' | 'close' = 'close';
  /** When to pull back from the close-up after landing. 0 once done or no longer wanted. */
  private pullBackAt = 0;
  /** When the best city starts to fade in. 0 until the view has pulled back, or the player takes over. */
  private bestAt = 0;
  private onLanded: (() => void) | undefined;
  private landed = false;
  private burst = 0;
  private feathers: Feather[] = [];
  private tween: { from: Camera; to: Camera; start: number; ms: number } | undefined;
  private spin: XY = [0, 0];
  private readonly pointers = new Map<number, XY>();
  /** The two cities marked on the soft map. */
  private ends: [PuzzleCity, PuzzleCity] | undefined;
  private hoppedAt = -Infinity;
  /** Moments of this scene that have already been heard or felt. */
  private readonly cued = new Set<string>();
  /** Whether the player has moved the map since it was last placed for them. */
  private moved = false;
  /** The view of just the two cities, once the player has started to guess. */
  private gathered: Camera | undefined;
  private covered = 0;
  /** The most that may be covered this round. The zoom allows for it, so that suggestions opening only slide the map. */
  private most = 0;
  /** Extra time to glide back from there before a reveal starts, in milliseconds. */
  private settle = 0;
  private pressedAt: XY = [0, 0];
  /** Whether the current press has turned into a drag or a pinch. */
  private dragging = false;
  /** The soft map itself, redrawn only when it moves. */
  private backdrop: { canvas: HTMLCanvasElement; key: string } | undefined;
  /** Which side of its place each name was last drawn on. */
  private readonly sides = new Map<string, number>();
  private lastKey = '';
  private last = 0;
  private dirty = true;
  private readonly resizer: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, left?: Left) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resizer = new ResizeObserver(() => this.resize());
    this.measure();
    this.camera = left?.camera ?? this.home();
    this.lines = left?.lines ?? 0;
    this.startCamera = this.camera;
    this.resizer.observe(canvas);
    this.listen();
    void loadShapes().then((shapes) => {
      this.shapes = shapes;
      this.dirty = true;
    });
    requestAnimationFrame(this.frame);
  }

  get isShown() {
    return this.canvas.isConnected;
  }

  // ---------- What to show ----------

  /** A softly colored map of the country. The two crows fly in, land on their cities and mark them. */
  showScene(ends: [PuzzleCity, PuzzleCity]) {
    this.mode = 'scene';
    this.ends = ends;
    this.moved = false;
    this.gathered = undefined;
    this.cued.clear();
    // Glide back from wherever the last round left the map.
    this.moveTo(this.home(), 900);
    this.startedAt = performance.now();
    crowImage(0);
    crowImage(1);
  }

  /** Every route of the day, appearing one after another on the same map. */
  showOverview(plays: Play[]) {
    this.mode = 'overview';
    this.plays = plays;
    this.current = undefined;
    this.startedAt = performance.now();
    this.moveTo(this.overview(), 900);
  }

  /** The country as it is during a round, unless a route runs off it. */
  private overview(): Camera {
    const home = this.home();
    const points = this.plays.flatMap(({ round }) => [round.a, round.b]);
    const fitted = this.frameSoft(points, home);
    return fitted.radius < home.radius ? fitted : home;
  }

  get left(): Left {
    return { camera: this.camera, lines: this.lines };
  }

  /** Where the landed bird's middle is on the page, or undefined if it is out of sight. */
  get birdSpot(): XY | undefined {
    const city = this.landed ? this.current?.guess.city : undefined;
    if (!city || !this.faces(at(city))) return undefined;
    this.aim(this.camera);
    const [x, y] = this.projection(at(city))!;
    if (x < 0 || x > this.width || y < 0 || y > this.height) return undefined;
    const box = this.canvas.getBoundingClientRect();
    const top = box.top + y - BIRD_SIZE / 2;
    return top > 0 && top < innerHeight ? [box.left + x, top] : undefined;
  }

  /** Flies the crows, then the scoring bird. Resolves when it lands, or at once if skipped. */
  play(play: Play): Promise<void> {
    this.finish();
    this.mode = 'play';
    this.current = play;
    this.landed = false;
    this.cued.clear();
    this.showing = 'close';
    this.pullBackAt = 0;
    this.bestAt = 0;
    this.burst = 0;
    this.feathers = [];
    this.tween = undefined;
    this.spin = [0, 0];
    this.pointers.clear();
    this.settle = this.moved ? view.settleMs : 0;
    this.moved = false;
    this.startedAt = performance.now() + this.settle;
    this.startCamera = this.camera;
    this.frameCurrent();
    birdImage(levelFor(play.guess.score).id);
    return new Promise((resolve) => {
      this.onLanded = resolve;
      if (still.matches) this.finish();
    });
  }

  finish() {
    if (this.mode !== 'play' || this.landed) return;
    const skipped = performance.now() - this.startedAt < this.total();
    this.landed = true;
    this.startedAt = performance.now() - this.total();
    if (still.matches) this.showing = 'whole';
    else this.pullBackAt = performance.now() + view.reveal.hold;
    const { guess } = this.current!;
    hush();
    if (!guess.city) {
      // Time ran out. There is no bird to look at, so go straight on to the best city.
      if (still.matches) this.camera = this.whole!;
      else this.pullBackAt = performance.now();
      this.dirty = true;
      this.onLanded?.();
      return;
    }
    // When skipped, the view still glides in rather than jumping.
    if (still.matches) this.camera = this.whole!;
    else if (skipped) this.moveTo(this.close!, 350);
    else this.camera = this.close!;
    this.dirty = true;
    this.aim(still.matches ? this.whole! : this.close!);
    const spot = this.projection(at(guess.city))!;
    this.feathers = [];
    const { id, cheer } = levelFor(guess.score);
    this.puff(spot, [birdColors[id], birdColors[id], '#fff'], 3 + Math.round(cheer * 11), 0.35 + cheer * 0.75);
    if (isRareFind(guess)) this.puff(spot, id === 'eagle' ? ['#ffd84d', '#fff3b8'] : [birdColors[id], '#fff'], 14, 1.6);
    buzz(isRareFind(guess) ? 'rare' : id);
    this.onLanded?.();
  }

  /** Back out to the whole route, where the best city then appears. */
  private pullBack() {
    this.pullBackAt = 0;
    this.showing = 'whole';
    this.bestAt ||= performance.now() + view.reveal.pullBack;
    this.moveTo(this.whole!, view.reveal.pullBack);
  }

  /**
   * Zooms in to the two cities and centers them in the part of the map that can be seen. covered is how much of its
   * lower edge is hidden now, and most is how much could be. Call it again whenever covered changes.
   */
  gather(covered: number, most: number) {
    if (this.mode !== 'scene' || !this.ends) return;
    const first = !this.gathered;
    if (!first && Math.abs(covered - this.covered) < 1) return;
    this.covered = covered;
    this.most = Math.max(covered, most);
    this.gathered = this.frameEnds(this.ends);
    // If the player has already placed the map themselves, leave it there.
    if (!this.moved) this.moveTo(this.gathered, first ? view.gather.ms : view.gather.slideMs);
  }

  /** The perched crows hop, for example when the player types. */
  hop() {
    this.hoppedAt = performance.now();
  }

  // ---------- Camera ----------

  private measure() {
    const box = this.canvas.getBoundingClientRect();
    this.width = Math.max(box.width, 1);
    this.height = Math.max(box.height, 1);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.ctx.lineCap = 'round';
    this.dirty = true;
  }

  private resize() {
    const { width, height } = this;
    this.measure();
    if (Math.abs(width - this.width) >= 1 || Math.abs(height - this.height) >= 1) {
      this.tween = undefined;
      if (this.gathered && this.ends) this.gathered = this.frameEnds(this.ends);
      if (this.mode === 'scene') this.camera = this.gathered ?? this.home();
      else if (this.mode === 'overview') this.camera = this.overview();
      else if (this.current) {
        this.frameCurrent();
        if (this.landed) this.camera = this.showing === 'whole' ? this.whole! : this.close!;
        else this.startCamera = this.camera = this.opening!;
      }
    }
    // Measuring wipes the canvas, so repaint before the browser shows it.
    this.draw(performance.now());
  }

  /** The whole country, with room at the sides for the edges to fade out. */
  private home(): Camera {
    return { lon: -96.5, lat: 38.2, tilt: 34, radius: Math.min(this.width * 1.16, this.height * 1.95) };
  }

  private get center(): XY {
    return [this.width / 2, this.height * 0.52];
  }

  private aim(camera: Camera) {
    const [x, y] = this.center;
    this.projection
      .scale(camera.radius)
      .rotate([-camera.lon, camera.tilt - camera.lat])
      .translate([x, y + camera.radius * Math.sin(camera.tilt * RAD)])
      .clipExtent([[-20, -20], [this.width + 20, this.height + 20]]);
  }

  /** The largest view that fits every point with the given tilt. */
  private frameAround(points: LatLon[], focus: LatLon, tilt: number): Camera {
    const unit = { lon: focus.lon, lat: focus.lat, tilt, radius: 1000 };
    this.aim(unit);
    const [cx, cy] = this.center;
    let radius = Infinity;
    for (const p of points) {
      const [x, y] = this.projection(at(p))!;
      const roomX = this.width / 2 - 54;
      const roomY = Math.max(y < cy ? cy - 60 : this.height - cy - 34, 12);
      radius = Math.min(radius, 1000 * (roomX / Math.max(Math.abs(x - cx), 0.01)), 1000 * (roomY / Math.max(Math.abs(y - cy), 0.01)));
    }
    return { ...unit, radius };
  }

  /** Fits the points on the soft map. Long routes get the usual map of the country, if everything is on it. */
  private frameSoft(points: LatLon[], focus: LatLon): Camera {
    const home = this.home();
    const fitted = this.frameAround(points, focus, home.tilt);
    if (fitted.radius >= home.radius) return { ...fitted, radius: Math.min(fitted.radius, home.radius * view.maxRouteZoom) };
    this.aim(home);
    const shown = points.every((p) => {
      const [x, y] = this.projection(at(p))!;
      return this.faces(at(p)) && x > 14 && x < this.width - 14 && y > 30 && y < this.height - 10;
    });
    return shown ? home : fitted;
  }

  /** Both cities, with room above for their crows and below for their names, clear of whatever hides the lower edge. */
  private frameEnds(ends: [LatLon, LatLon]): Camera {
    const home = this.home();
    const middle = midpoint(...ends);
    const [left, right, top, bottom] = [66, this.width - 66, 62, this.height - Math.max(this.covered, 20) - 34];
    const shortest = this.height - Math.max(this.most, 20) - 34 - top;
    const box = (camera: Camera) => {
      this.aim(camera);
      const spots = ends.map((p) => this.projection(at(p))!);
      const [xs, ys] = [spots.map((p) => p[0]), spots.map((p) => p[1])];
      return { x: Math.min(...xs), y: Math.min(...ys), width: Math.abs(xs[0]! - xs[1]!), height: Math.abs(ys[0]! - ys[1]!) };
    };
    let camera: Camera = { ...home, lat: middle.lat, lon: middle.lon };
    const { width, height } = box(camera);
    const fits = Math.min((right - left) / Math.max(width, 1), Math.max(shortest, 40) / Math.max(height, 1));
    // A route across the country may need a slightly wider view than usual.
    const by = Math.min(Math.max(fits, view.gather.minZoom), view.gather.maxZoom);
    camera = { ...camera, radius: home.radius * by };
    // Slide until the pair sits in the middle of the clear part. The globe is curved, so it takes a few goes.
    for (let i = 0; i < 10; i++) {
      const now = box(camera);
      const degrees = 1 / (camera.radius * RAD);
      camera = {
        ...camera,
        lon: camera.lon + ((now.x + now.width / 2 - (left + right) / 2) * degrees) / Math.cos(camera.lat * RAD),
        lat: camera.lat - ((now.y + now.height / 2 - (top + bottom) / 2) * degrees) / Math.cos(camera.tilt * RAD),
      };
    }
    return camera;
  }

  private frameCurrent() {
    const { round, guess } = this.current!;
    const middle = midpoint(round.a, round.b);
    // The crows cross the map just as the player left it.
    this.opening = this.gathered ?? this.home();
    this.whole = this.frameSoft([round.a, round.b, guess.city ?? round.best], middle);

    const edge = (view.minCloseUpMiles / 2 / config.earthRadiusMiles) / RAD;
    const around = [-edge, edge].flatMap((d) => [{ lat: middle.lat + d, lon: middle.lon }, { lat: middle.lat, lon: middle.lon + d / Math.cos(middle.lat * RAD) }]);
    const target = guess.city ?? round.best;
    const focus = midpoint(middle, { lat: target.lat + 1e-6, lon: target.lon });
    this.close = this.frameAround([middle, target, ...around], focus, this.home().tilt);
  }

  private moveTo(to: Camera, ms: number) {
    this.spin = [0, 0];
    if (still.matches) this.camera = to;
    else this.tween = { from: this.camera, to, start: performance.now(), ms };
    this.dirty = true;
  }

  // ---------- Input ----------

  private listen() {
    const { canvas, pointers } = this;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.movable) return;
      if (!pointers.size) {
        this.pressedAt = [e.clientX, e.clientY];
        this.dragging = false;
      }
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      this.spin = [0, 0];
      // While guessing, a tap only makes the crows hop, so the map keeps gliding until it is really dragged.
      if (this.mode !== 'scene') this.takeOver();
    });
    // Pressing the map must not take the cursor out of the text box, which would close a phone's keyboard.
    canvas.addEventListener('mousedown', (e) => {
      if (this.mode === 'scene') e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      const before = pointers.get(e.pointerId);
      if (!before) return;
      const now: XY = [e.clientX, e.clientY];
      // A finger is never perfectly still, so a few pixels don't count as a drag.
      if (this.mode === 'scene' && !this.dragging && pointers.size < 2 && this.fromPress(e) < 6) return;
      this.dragging = true;
      this.takeOver();
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)![1];
        const gap = (p: XY) => Math.hypot(p[0] - other[0], p[1] - other[1]);
        this.zoom(gap(now) / Math.max(gap(before), 1));
      } else {
        this.spin = [now[0] - before[0], now[1] - before[1]];
        this.turn(...this.spin);
      }
      pointers.set(e.pointerId, now);
    });
    const release = (e: PointerEvent) => pointers.delete(e.pointerId);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('click', (e) => {
      if (this.mode !== 'scene' || this.dragging) return;
      const box = canvas.getBoundingClientRect();
      this.puff([e.clientX - box.left, e.clientY - box.top], Object.values(birdColors), 10);
      this.hop();
    });
    // A plain wheel still scrolls the page. Trackpad pinches arrive with ctrlKey set.
    canvas.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (!this.movable) return;
      this.takeOver();
      this.zoom(Math.exp(-e.deltaY * 0.01));
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = 40;
      const moves: Record<string, () => void> = {
        ArrowLeft: () => this.turn(step, 0), ArrowRight: () => this.turn(-step, 0),
        ArrowUp: () => this.turn(0, step), ArrowDown: () => this.turn(0, -step),
        '+': () => this.zoom(1.25), '=': () => this.zoom(1.25), '-': () => this.zoom(0.8),
      };
      const move = moves[e.key];
      if (!move || !this.movable) return;
      e.preventDefault();
      this.takeOver();
      move();
    });
  }

  /** The map can be moved while guessing and once the bird has landed, but not on the start screen or mid-flight. */
  private get movable() {
    return this.mode === 'scene' ? !!this.ends : this.mode === 'overview' || this.landed;
  }

  private fromPress(e: MouseEvent) {
    return Math.hypot(e.clientX - this.pressedAt[0], e.clientY - this.pressedAt[1]);
  }

  /** The player has the map now, so it stops moving on its own. */
  private takeOver() {
    this.moved = true;
    this.tween = undefined;
    if (this.mode !== 'play') return;
    this.pullBackAt = 0;
    this.bestAt ||= performance.now();
  }

  private turn(dx: number, dy: number) {
    const degrees = 1 / (this.camera.radius * RAD);
    const lat = Math.min(75, Math.max(-60, this.camera.lat + dy * degrees));
    this.camera = { ...this.camera, lat, lon: this.camera.lon - (dx * degrees) / Math.max(Math.cos(lat * RAD), 0.3) };
    this.dirty = true;
  }

  private zoom(by: number) {
    const radius = Math.min(60_000, Math.max(this.home().radius * 0.8, this.camera.radius * by));
    this.camera = { ...this.camera, radius };
    this.dirty = true;
  }

  // ---------- Loop ----------

  private readonly frame = (now: number) => {
    if (!this.canvas.isConnected) {
      this.resizer.disconnect();
      return;
    }
    requestAnimationFrame(this.frame);
    const box = this.canvas.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) return;
    const elapsed = now - this.last;
    const busy = this.tween || this.lines !== this.linesGoal(now) || this.pointers.size || this.feathers.length || (this.mode === 'play' && (now - this.startedAt < this.total() + view.burst || now - this.bestAt < BEST_FADE));
    // Resting motion is slow, so half the frames are enough and spare the battery.
    if (!busy && !this.dirty && (still.matches || elapsed < 30)) return;
    const seconds = Math.min(elapsed, 100) / 1000;
    this.last = now;
    this.dirty = false;
    this.step(now, seconds);
    this.draw(now);
  };

  /** State lines arrive with the best city, once knowing where they are can't help. */
  private linesGoal(now: number) {
    if (this.mode === 'play') return this.landed && this.bestAt && now >= this.bestAt ? 1 : 0;
    return this.mode === 'overview' ? 1 : 0;
  }

  /** Does something once, the first time its moment has come. */
  private cue(moment: string, due: boolean, act: () => void) {
    if (!due || this.cued.has(moment)) return;
    this.cued.add(moment);
    act();
  }

  private step(now: number, seconds: number) {
    if (this.mode === 'scene' && this.ends) {
      const { delay, flight, stagger } = view.arrival;
      const since = still.matches ? Infinity : now - this.startedAt - delay - flight;
      this.cue('arrival', since >= -flight && !still.matches, () => playSound('arrive', true));
      this.cue('first crow', since >= 0, () => buzz('crow'));
      this.cue('second crow', since >= stagger, () => buzz('crow'));
    }
    const goal = this.linesGoal(now);
    const most = still.matches ? 1 : (seconds * 1000) / BEST_FADE;
    this.lines += Math.min(Math.max(goal - this.lines, -most), most);
    if (this.pullBackAt && now > this.pullBackAt) this.pullBack();
    if (this.tween) {
      const t = clamp01((now - this.tween.start) / this.tween.ms);
      this.camera = mixCamera(this.tween.from, this.tween.to, glide(t));
      if (t === 1) this.tween = undefined;
    } else if (!this.pointers.size && Math.hypot(...this.spin) > 0.2) {
      this.turn(...this.spin);
      const slow = 0.05 ** seconds;
      this.spin = [this.spin[0] * slow, this.spin[1] * slow];
    }
    if (this.mode === 'play' && !this.landed) {
      const { crouch, fly, meet, zoom } = view.reveal;
      const t = now - this.startedAt;
      const zoomAt = crouch + fly + meet;
      this.cue('flight', t >= crouch, () => playSound('flight', true));
      this.cue('flag', t >= crouch + fly, () => buzz('flag'));
      this.cue('trace', !!this.current!.guess.city && t >= zoomAt + zoom, () => buzz('trace'));
      this.camera = t < zoomAt || !this.current!.guess.city
        ? mixCamera(this.startCamera, this.opening!, glide(clamp01((t + this.settle) / (crouch + this.settle))))
        : mixCamera(this.opening!, this.close!, glide(clamp01((t - zoomAt) / zoom)));
      if (t >= this.total()) this.finish();
    }
  }

  private total() {
    const { crouch, fly, meet, zoom, trace } = view.reveal;
    return crouch + fly + meet + (this.current?.guess.city ? zoom + trace : 0);
  }

  private puff([x, y]: XY, colors: string[], count: number, force = 1, strength = 1) {
    if (still.matches) return;
    const from = this.projection.invert!([x, y]);
    if (!from || Number.isNaN(from[0])) return;
    const born = performance.now();
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = (40 + Math.random() * 110) * force;
      this.feathers.push({
        from, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 50 * Math.min(force * 2, 1), strength, turn: angle, spin: (Math.random() - 0.5) * 7,
        born, color: colors[i % colors.length]!,
      });
    }
  }

  // ---------- Drawing ----------

  private draw(now: number) {
    this.drawSoftMap();
    if (this.mode === 'scene') {
      if (this.ends) this.drawArrivals(this.ends, now);
      else this.drawCircling(now);
    } else {
      if (this.mode === 'overview') this.plays.forEach((p, i) => this.drawSummary(p, now - this.startedAt - 400 - i * 220));
      else this.drawPlay(now);
    }
    this.drawFeathers(now);
  }

  private drawGround() {
    const { ctx, camera, width, height, shapes } = this;
    this.aim(camera);
    const [cx, cy] = this.projection.translate();
    const r = camera.radius;
    ctx.clearRect(0, 0, width, height);
    const disc = new Path2D();
    disc.arc(cx, cy, r, 0, TAU);
    const sea = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.5, r * 0.05, cx, cy, r);
    sea.addColorStop(0, '#8fcbdc');
    sea.addColorStop(0.6, '#4f9dbb');
    sea.addColorStop(1, '#2b6c8f');
    ctx.fillStyle = sea;
    ctx.fill(disc);

    if (shapes) {
      const ground = this.ground();
      const country = r > 9000 ? shapes.near : shapes.far;
      this.painted(this.outline(shapes.world), ground, Math.min(4, 1.5 + r / 400) * 0.6);
      ctx.fillStyle = '#5ba6c1';
      ctx.fill(this.outline(shapes.lakes));
      const usa = this.outline(country.usa);
      this.painted(usa, ground, 0);
      ctx.strokeStyle = 'rgba(84,78,58,.2)';
      ctx.lineWidth = 0.8;
      ctx.stroke(usa);
      if (this.lines) this.stroke(country.borders, `rgba(84,78,58,${0.3 * this.lines})`, 0.9);
    }

    // Light from the upper left, falling off toward the far edge.
    const shade = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.55, r * 0.2, cx - r * 0.1, cy - r * 0.15, r * 1.18);
    shade.addColorStop(0, 'rgba(255,255,255,.22)');
    shade.addColorStop(0.45, 'rgba(255,255,255,0)');
    shade.addColorStop(0.8, 'rgba(10,28,52,.25)');
    shade.addColorStop(1, 'rgba(10,28,52,.62)');
    ctx.fillStyle = shade;
    ctx.fill(disc);
  }

  private outline(shape: GeoPermissibleObjects) {
    const path = new Path2D();
    geoPath(this.projection, path as unknown as CanvasRenderingContext2D)(shape);
    return path;
  }

  private stroke(shape: GeoPermissibleObjects, color: string, width: number, dash: number[] = []) {
    const { ctx } = this;
    ctx.beginPath();
    geoPath(this.projection, ctx)(shape);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private line(points: XY[], color: string, width: number, dash?: number[]) {
    this.stroke({ type: 'LineString', coordinates: points }, color, width, dash);
  }

  private faces(p: XY) {
    const [lon, lat] = this.projection.rotate();
    return geoDistance(p, [-lon, -lat]) < Math.PI / 2;
  }

  /** Where a point sits on screen when raised above the ground by a fraction of the globe's radius. */
  private raised(p: XY, height: number): XY {
    const [x, y] = this.projection(p)!;
    const [cx, cy] = this.projection.translate();
    return [cx + (x - cx) * (1 + height), cy + (y - cy) * (1 + height)];
  }

  /** The country with its edges fading out, kept as a picture until the camera moves. */
  private drawSoftMap() {
    const { ctx, canvas, camera, width, height } = this;
    const key = [camera.lon.toFixed(3), camera.lat.toFixed(3), camera.radius, canvas.width, canvas.height, this.lines, !!this.shapes].join();
    if (this.backdrop?.key !== key) {
      this.drawGround();
      // Fade only the map, so crows and labels near the edge stay solid.
      const [x, y] = this.center;
      const across = Math.min(width / 2, camera.radius * 0.5);
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.translate(x, height / 2);
      ctx.scale(across, Math.min(height / 2, y));
      const fade = ctx.createRadialGradient(0, 0, 0.66, 0, 0, 0.99);
      fade.addColorStop(0, '#000');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(-width, -height, width * 2, height * 2);
      ctx.restore();
      // While the camera moves, each view is seen once and isn't worth keeping.
      const moving = key !== this.lastKey;
      this.lastKey = key;
      if (moving) return;
      const copy = this.backdrop?.canvas ?? document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d')!.drawImage(canvas, 0, 0);
      this.backdrop = { canvas: copy, key };
    } else {
      this.aim(camera);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(this.backdrop.canvas, 0, 0, width, height);
    }
  }

  /** Before the first round, the two crows drift around the country on opposite sides of one wide loop. */
  private drawCircling(now: number) {
    for (const i of [0, 1] as const) {
      const turn = (still.matches ? 0.4 : now / 14_000) * TAU + i * Math.PI;
      const loop = (t: number): XY => {
        const angle = turn + (t - 0.5) * 0.5;
        return [-97 - 15 * Math.cos(angle), 39.5 + 6 * Math.sin(angle)];
      };
      this.flight(loop, 0.5, 30 / this.camera.radius, 17, now, '#17212b', crowColors[i]);
    }
  }

  /** Each crow flies in from its side of the map and lands, and a mark spreads where it touches down. */
  private drawArrivals(ends: [PuzzleCity, PuzzleCity], now: number) {
    const { ctx } = this;
    const { delay, flight, stagger } = view.arrival;
    const landed: Label[] = [];
    // The farther north, the earlier it is drawn, so nearer crows stand in front.
    const order = ([0, 1] as const).toSorted((i, j) => ends[j].lat - ends[i].lat);
    for (const i of order) {
      const city = ends[i];
      const fromWest = city.lon < ends[1 - i]!.lon;
      const since = still.matches ? Infinity : now - this.startedAt - delay - i * stagger;
      if (since < flight) {
        const start: XY = fromWest ? [-134, city.lat + 5] : [-60, city.lat + 3];
        const t = clamp01(since / flight);
        if (since > 0) this.flight(geoInterpolate(start, at(city)), 1 - (1 - t) ** 2, 80 / this.camera.radius, 17, now, '#17212b', crowColors[i]);
        continue;
      }
      const ripple = clamp01((since - flight) / 900);
      if (ripple < 1) {
        const [x, y] = this.projection(at(city))!;
        ctx.beginPath();
        ctx.ellipse(x, y, 7 + ripple * 24, (7 + ripple * 24) * 0.8, 0, 0, TAU);
        ctx.strokeStyle = crowColors[i];
        ctx.globalAlpha = 1 - ripple;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      this.dot(city, crowColors[i], 6);

      // Breathing at rest, with a hop on landing and whenever the player types.
      const hopping = clamp01(Math.min(since - flight, now - this.hoppedAt - i * 90) / 380);
      const breath = still.matches ? 0 : Math.sin(now / 420 + i * 2) * 0.025;
      this.standing(i, ends, still.matches ? 0 : Math.sin(hopping * Math.PI) * 9, 1 + breath);
      landed.push([city, city.name, '#1d2b38', true]);
    }
    this.label(landed);
  }

  /** A crow on its city, looking toward the other one. */
  private standing(i: 0 | 1, ends: [LatLon, LatLon], hop: number, stretch: number) {
    const { ctx } = this;
    const size = Math.min(40, Math.max(26, this.home().radius / 13));
    const [x, y] = this.projection(at(ends[i]))!;
    ctx.save();
    ctx.translate(x, y - 5 - hop);
    ctx.scale(ends[i].lon < ends[1 - i]!.lon ? 1 : -1, stretch);
    ctx.drawImage(crowImage(i), -size / 2, -size, size, size);
    ctx.restore();
  }

  /** The soft ground colors under the current view, on a coarse grid. Stretching it back up smooths it. */
  private ground(): HTMLCanvasElement {
    const small = document.createElement('canvas');
    small.width = Math.ceil(this.width / GRID);
    small.height = Math.ceil(this.height / GRID);
    const paint = small.getContext('2d')!;
    const pixels = paint.createImageData(small.width, small.height);
    for (let i = 0; i < small.width * small.height; i++) {
      const place = this.projection.invert!([((i % small.width) + 0.5) * GRID, (Math.floor(i / small.width) + 0.5) * GRID]);
      if (!place || Number.isNaN(place[0])) continue;
      pixels.data.set([...groundAt(...place), 255], i * 4);
    }
    paint.putImageData(pixels, 0, 0);
    return small;
  }

  private painted(outline: Path2D, ground: HTMLCanvasElement, lift: number) {
    const { ctx } = this;
    if (lift) {
      ctx.save();
      ctx.translate(lift * 0.4, lift);
      ctx.fillStyle = '#a9b08a';
      ctx.fill(outline);
      ctx.restore();
    }
    ctx.save();
    ctx.clip(outline);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(ground, 0, 0, ground.width * GRID, ground.height * GRID);
    ctx.restore();
  }

  /** One route of the day, drawing itself in the color of the bird it earned. */
  private drawSummary({ round, guess }: Play, since: number) {
    const t = still.matches ? 1 : clamp01(since / 500);
    if (!t) return;
    const { id } = levelFor(guess.score);
    const path = [at(round.a), geoInterpolate(at(round.a), at(round.b))(glide(t))];
    // A pale edge keeps each color clear of the ground and of the routes it crosses.
    this.line(path, 'rgba(255,253,247,.9)', 7);
    // The eagle's usual dark gold is too close to the turkey's brown on a map.
    this.line(path, id === 'eagle' ? '#e5a50a' : birdColors[id], 4);
    for (const c of t < 1 ? [round.a] : [round.a, round.b]) this.dot(c, '#1d2b38', 3.5);
  }

  private drawPlay(now: number) {
    const { round, guess } = this.current!;
    const { ctx, landed } = this;
    const { crouch, fly, meet, zoom, trace } = view.reveal;
    const t = now - this.startedAt;
    const middle = midpoint(round.a, round.b);
    const flown = ease(clamp01((t - crouch) / fly));
    const arrived = landed || t >= crouch + fly;

    // The path runs from the flag along the route, then turns off to the guess, at one even pace.
    const target = guess.city ?? middle;
    const foot = footOnLine(makeRoute(round.a, round.b), target);
    const along = geoDistance(at(middle), at(foot));
    const across = geoDistance(at(foot), at(target));
    // It pauses on arrival, before the bird appears.
    const drawn = !guess.city ? 0 : landed ? 1 : glide(clamp01((t - crouch - fly - meet - zoom) / (trace * 0.88)));
    const reached = drawn * (along + across);
    const turn = geoInterpolate(at(middle), at(foot))(along ? Math.min(reached / along, 1) : 1);
    const tip = geoInterpolate(at(foot), at(target))(across ? clamp01((reached - along) / across) : 1);

    ([[round.a, 0], [round.b, 1]] as const).forEach(([from, i]) => {
      const path = geoInterpolate(at(from), at(middle));
      const half = geoDistance(at(from), at(middle));
      // The dashed part takes the place of the solid line it covers.
      const covered = drawn > 0 && geoDistance(at(foot), at(from)) < Math.hypot(half, along);
      const solid = covered ? Math.max(0, 1 - Math.min(reached, along) / half) : flown * 0.999;
      if (solid > 0) this.line([at(from), path(solid)], '#1d2b38', 3);
      // The crows dwindle as they meet, so they don't need a burst to hide them vanishing.
      const size = 19 * (1 - glide(clamp01((t - crouch - fly + 200) / 200)));
      if (!arrived && flown > 0) this.flight(path, flown, half * 0.32, size, now, '#17212b', crowColors[i]);
    });

    const since = landed && !still.matches ? now - this.startedAt - this.total() : landed ? Infinity : 0;
    if (drawn > 0) {
      const path = (color: string) => {
        if (along > 1e-6) this.line([at(middle), turn], color, 2.5, [4, 6]);
        if (reached > along && across > 1e-6) this.line([at(foot), tip], color, 2.5, [4, 6]);
      };
      path(UNKNOWN);
      // The bird's color washes over the gray once it appears.
      if (landed) {
        ctx.globalAlpha = clamp01(since / 500);
        path(pathColor(levelFor(guess.score).id));
        ctx.globalAlpha = 1;
      }
    }

    this.dot(round.a, crowColors[0], 6);
    this.dot(round.b, crowColors[1], 6);
    if (flown === 0) {
      const squat = 1 - 0.24 * Math.sin(clamp01(t / crouch) * Math.PI);
      for (const i of [0, 1] as const) this.standing(i, [round.a, round.b], 0, squat);
    }

    if (arrived) {
      if (!this.burst) {
        this.burst = now;
        if (!landed) this.puff(this.projection(at(middle))!, ['#2c3844', '#5b6670'], 4, 0.25, 0.55);
      }
      if (landed) this.drawBurst(guess, now);
    }
    // Nearer things are drawn later, so whichever stands farther south is in front.
    const flagInFront = this.projection(at(middle))![1] >= this.projection(at(target))![1];
    if (arrived && !flagInFront) this.flag(middle, now);

    const labels: Label[] = [
      [round.a, round.a.name, '#1d2b38', !landed],
      [round.b, round.b.name, '#1d2b38', !landed],
    ];
    if (landed) {
      if (guess.city) labels.unshift([guess.city, guess.city.name, birdColors[levelFor(guess.score).id], true]);
      const best = !this.bestAt ? 0 : still.matches ? 1 : glide(clamp01((now - this.bestAt) / BEST_FADE));
      if (best > 0 && round.best.id !== guess.city?.id) {
        ctx.globalAlpha = best;
        this.dot(round.best, '#c79a1f', 2 + 3 * best);
        ctx.globalAlpha = 1;
        labels.push([round.best, round.best.name, '#7a5a05', false, best]);
      }
      this.perch(guess, BIRD_SIZE, clamp01(since / 450));
    }
    if (arrived && flagInFront) this.flag(middle, now);
    this.label(labels, landed ? middle : undefined);
  }

  /** A soft wash of the bird's color where it lands. The better the guess, the wider it spreads. */
  private drawBurst(guess: SavedGuess, now: number) {
    const t = (now - this.startedAt - this.total()) / view.burst;
    const { id, cheer } = levelFor(guess.score);
    if (!guess.city || still.matches || !cheer || t < 0 || t >= 1) return;
    const { ctx } = this;
    const [x, y] = this.projection(at(guess.city))!;
    const reach = (30 + 130 * cheer) * (1 - (1 - t) ** 3);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
    glow.addColorStop(0, birdColors[id]);
    glow.addColorStop(1, `${birdColors[id]}00`);
    ctx.save();
    ctx.globalAlpha = (0.2 + 0.3 * cheer) * (1 - t);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, reach, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = birdColors[id];
    ctx.lineWidth = 2.5 * (1 - t);
    ctx.beginPath();
    ctx.arc(x, y, reach * 0.8, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  private dot(p: LatLon, color: string, size: number, ring = '#fff') {
    if (!this.faces(at(p))) return;
    const { ctx } = this;
    const [x, y] = this.projection(at(p))!;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = ring;
    ctx.stroke();
  }

  /** A flag planted in the map: it stands up from the ground, waves, and casts a shadow. */
  private flag(p: LatLon, now: number) {
    if (!this.faces(at(p))) return;
    const { ctx } = this;
    const [x, y] = this.projection(at(p))!;
    const t = still.matches ? 1 : clamp01((now - this.burst) / 650);
    // Shoots up, overshoots a little, and settles.
    const grow = 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
    const tall = 33 * grow;
    const long = 20 * grow;
    const time = still.matches ? 0 : now / 190;
    const wave = (d: number) => Math.sin(time - d * 0.27) * d * 0.13;
    ctx.save();
    ctx.translate(x, y);

    // Shadow, lying on the ground away from the light.
    ctx.fillStyle = ctx.strokeStyle = 'rgba(30,35,40,.24)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tall * 0.72, tall * 0.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tall * 0.72, tall * 0.3);
    ctx.lineTo(tall * 0.72 + long * 0.85, tall * 0.3 + wave(long) * 0.4);
    ctx.lineTo(tall * 0.45 + long * 0.85, tall * 0.185 + wave(long) * 0.4);
    ctx.lineTo(tall * 0.45, tall * 0.185);
    ctx.fill();

    // The hole it stands in.
    ctx.beginPath();
    ctx.ellipse(0, 0, 5.5, 2.6, 0, 0, TAU);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.2, 1.5, 0, 0, TAU);
    ctx.fillStyle = '#1d2b38';
    ctx.fill();

    const pole = ctx.createLinearGradient(-1.5, 0, 1.5, 0);
    pole.addColorStop(0, '#fff');
    pole.addColorStop(0.45, '#d5dade');
    pole.addColorStop(1, '#6f7b85');
    ctx.fillStyle = pole;
    ctx.fillRect(-1.4, -tall, 2.8, tall);

    // Cloth in thin strips, lit by which way each part of the wave faces.
    const depth = 13 * grow;
    for (let d = 0; d < long; d += 1) {
      const turn = still.matches ? 0 : Math.cos(time - d * 0.27) * Math.min(1, d / 10);
      ctx.fillStyle = `hsl(146 52% ${38 + turn * 8}%)`;
      ctx.fillRect(1.4 + d, -tall + 1 + wave(d), 1.6, depth - d * 0.12);
    }
    const knob = ctx.createRadialGradient(-1.2, -tall - 2.5, 0.3, 0, -tall - 1, 4);
    knob.addColorStop(0, '#fff6cf');
    knob.addColorStop(1, '#d29a1c');
    ctx.fillStyle = knob;
    ctx.beginPath();
    ctx.arc(0, -tall - 1, 2.5, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /** The landed bird. Good ones pop up; poor ones drop, flop flat, and end up slouching. landing runs 0 to 1. */
  private perch(guess: SavedGuess, size: number, landing: number) {
    if (!guess.city || !this.faces(at(guess.city))) return;
    const { id, cheer } = levelFor(guess.score);
    this.dot(guess.city, birdColors[id], 4);
    const [x, y] = this.projection(at(guess.city))!;
    const { ctx } = this;
    const glum = cheer === 0 ? 1 : cheer < 0.2 ? 0.5 : 0;
    this.shadow(x, y + 2, size * 0.35);
    ctx.save();
    ctx.translate(x, y);
    if (glum) {
      const fall = clamp01(landing / 0.45);
      const flop = Math.sin(clamp01((landing - 0.45) / 0.55) * Math.PI);
      ctx.translate(0, -26 * (1 - fall ** 2));
      ctx.rotate(0.16 * glum * fall);
      ctx.scale(1 + 0.25 * flop * glum, 1 - 0.35 * flop * glum);
    } else {
      const pop = 1 + (1 + cheer) * (landing - 1) ** 3 + cheer * (landing - 1) ** 2;
      ctx.scale(pop, pop);
    }
    ctx.drawImage(birdImage(id), -size / 2, -size, size, size);
    ctx.restore();
  }

  /** Names places without covering birds, the flag, or each other. */
  private label(items: Label[], flag?: LatLon) {
    const { ctx } = this;
    ctx.font = '700 14px Arial, Helvetica, sans-serif';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'center';
    const taken: [number, number, number, number][] = [];
    if (flag && this.faces(at(flag))) {
      const [x, y] = this.projection(at(flag))!;
      taken.push([x - 4, y - 36, x + 23, y]);
    }
    for (const [place, , , hasBird] of items) {
      if (!hasBird || !this.faces(at(place))) continue;
      const [x, y] = this.projection(at(place))!;
      taken.push([x - 16, y - 44, x + 16, y + 6]);
    }
    for (const [place, text, color, hasBird, alpha = 1] of items) {
      if (!this.faces(at(place))) continue;
      const [x, y] = this.projection(at(place))!;
      if (x < 0 || x > this.width || y < 0 || y > this.height) continue;
      // Fades near the edge rather than blinking out.
      const visible = alpha * clamp01((Math.min(x, this.width - x, y, this.height - y) - 2) / 12);
      const w = ctx.measureText(text).width;
      const spots: XY[] = [[x, y + 23], [x + w / 2 + 19, y + 5], [x - w / 2 - 19, y + 5], [x, y - (hasBird ? 50 : 14)],
        [x - w / 2 - 10, y + 20], [x + w / 2 + 10, y + 20], [x - w / 2 - 10, y - 10], [x + w / 2 + 10, y - 10], [x, y + 38]];
      // Stays on the side it was on for as long as it fits there.
      const usual = this.sides.get(text) ?? 0;
      const order = [usual, ...spots.map((_, i) => i).filter((i) => i !== usual)];
      for (const side of order) {
        const [spotX, sy] = spots[side]!;
        // Slide sideways rather than run off the edge.
        const sx = Math.min(Math.max(spotX, w / 2 + 8), this.width - w / 2 - 8);
        const box: [number, number, number, number] = [sx - w / 2 - 2, sy - 14, sx + w / 2 + 2, sy + 4];
        const clear = taken.every((b) => box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]);
        if (!clear || box[0] < 4 || box[2] > this.width - 4 || box[1] < 4 || box[3] > this.height - 4) continue;
        taken.push(box);
        this.sides.set(text, side);
        ctx.globalAlpha = visible;
        ctx.strokeStyle = 'rgba(255,253,247,.95)';
        ctx.lineWidth = 4;
        ctx.strokeText(text, sx, sy);
        ctx.fillStyle = color;
        ctx.fillText(text, sx, sy);
        ctx.globalAlpha = 1;
        break;
      }
    }
  }

  // ---------- Birds in the air ----------

  /** A bird partway along a path, raised above the ground with its shadow below. */
  private flight(path: (t: number) => XY, t: number, lift: number, size: number, now: number, color: string, accent: string) {
    const place = (k: number): XY => this.raised(path(k), lift * 4 * k * (1 - k));
    const ground = path(t);
    if (!this.faces(ground)) return;
    const [gx, gy] = this.projection(ground)!;
    this.shadow(gx, gy, size * 0.8);
    const [x, y] = place(t);
    const [px, py] = place(Math.max(t - 0.02, 0));
    const [nx, ny] = place(Math.min(t + 0.02, 1));
    const angle = Math.atan2(ny - py, nx - px);
    this.flyer(x, y, angle, size, now / 60, color, accent);
  }

  private shadow(x: number, y: number, size: number) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(16,30,44,.28)';
    ctx.beginPath();
    ctx.ellipse(x, y, size, size * 0.35, 0, 0, TAU);
    ctx.fill();
  }

  private flyer(x: number, y: number, angle: number, size: number, beat: number, color: string, accent: string) {
    const { ctx } = this;
    const flap = Math.sin(beat);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    if (Math.abs(angle) > Math.PI / 2) ctx.scale(1, -1);
    ctx.scale(size / 20, size / 20);
    const wing = (shift: number, reach: number) => {
      ctx.beginPath();
      ctx.moveTo(6 + shift, -1);
      ctx.quadraticCurveTo(2 + shift, -reach, -9 + shift, -reach * 1.15);
      ctx.quadraticCurveTo(-6 + shift, -reach * 0.3, -5 + shift, 1);
      ctx.fill();
    };
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.8;
    wing(3, 17 * flap);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(16, -3.5);
    ctx.quadraticCurveTo(5, -7, -10, -1.5);
    ctx.lineTo(-22, -4);
    ctx.lineTo(-21, 4);
    ctx.lineTo(-10, 2);
    ctx.quadraticCurveTo(5, 7, 16, 2.5);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(8, -5.2, 3.2, 10);
    ctx.fillStyle = color;
    wing(0, 19 * flap);
    ctx.restore();
  }

  private drawFeathers(now: number) {
    const { ctx } = this;
    this.feathers = this.feathers.filter((f) => now - f.born < 1500);
    for (const f of this.feathers) {
      const s = (now - f.born) / 1000;
      const [x, y] = this.projection(f.from)!;
      const drag = (1 - Math.exp(-2.5 * s)) / 2.5;
      ctx.save();
      ctx.globalAlpha = (1 - s / 1.5) * f.strength;
      ctx.translate(x + f.vx * drag + Math.sin(s * 6 + f.turn) * 5, y + f.vy * drag + 45 * s * s);
      ctx.rotate(f.turn + f.spin * s);
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, 7 * Math.sqrt(f.strength), 2.3 * Math.sqrt(f.strength), 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }
}
