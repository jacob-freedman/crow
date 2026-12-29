import { config, type Level } from './config.ts';

export interface LatLon {
  lat: number;
  lon: number;
}
type Vec = readonly [number, number, number];

const R = config.earthRadiusMiles;
const RAD = Math.PI / 180;

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec): Vec => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function toVector({ lat, lon }: LatLon): Vec {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

export function distanceMiles(a: LatLon, b: LatLon): number {
  const u = toVector(a);
  const v = toVector(b);
  return R * Math.atan2(Math.hypot(...cross(u, v)), dot(u, v));
}

/** What a route is scored against: plane normal, midpoint, direction at the midpoint, and forgiveness. */
export interface Route {
  n: Vec;
  m: Vec;
  t: Vec;
  /** Widths of the accuracy curve in miles, larger for longer routes. */
  perpWidth: number;
  parWidth: number;
}

export function makeRoute(a: LatLon, b: LatLon): Route {
  const u = toVector(a);
  const v = toVector(b);
  const n = normalize(cross(u, v));
  const m = normalize([u[0] + v[0], u[1] + v[1], u[2] + v[2]]);
  const { perpWidth, parWidth, referenceMiles, widthGrowth } = config.scoring;
  const scale = (distanceMiles(a, b) / referenceMiles) ** widthGrowth;
  return { n, m, t: cross(n, m), perpWidth: perpWidth * scale, parWidth: parWidth * scale };
}

/** The nearest point on the route's line to a city. */
export function footOnLine({ m, t }: Route, city: LatLon): LatLon {
  const v = toVector(city);
  const along = Math.atan2(dot(v, t), dot(v, m));
  const at = (k: 0 | 1 | 2) => Math.cos(along) * m[k] + Math.sin(along) * t[k];
  return { lat: Math.asin(at(2)) / RAD, lon: Math.atan2(at(1), at(0)) / RAD };
}

export function midpoint(a: LatLon, b: LatLon): LatLon {
  const { m } = makeRoute(a, b);
  return { lat: Math.asin(m[2]) / RAD, lon: Math.atan2(m[1], m[0]) / RAD };
}

export function rarity(population: number): number {
  const { rarityZeroPopulation, rarityRange } = config.scoring;
  return clamp(Math.log10(rarityZeroPopulation / population) / Math.log10(rarityRange), 0, 1);
}

export interface Guess {
  /** Distance off the great-circle line, in miles. */
  perp: number;
  /** Distance from the midpoint along the line, in miles. */
  par: number;
  score: number;
}

/** The raw score, before allowing for how hard the pair is. */
export function scoreGuess(route: Route, city: LatLon & { population: number }): Guess {
  const v = toVector(city);
  const perp = Math.abs(R * Math.asin(clamp(dot(v, route.n), -1, 1)));
  const par = Math.abs(R * Math.atan2(dot(v, route.t), dot(v, route.m)));
  const miss = (perp / route.perpWidth) ** 2 + (par / route.parWidth) ** 2;
  const accuracy = 1 / (1 + config.scoring.falloff * miss);
  return { perp, par, score: Math.round(100 * accuracy * (1 + config.scoring.rarityBonus * rarity(city.population))) };
}

type Round = { a: LatLon; b: LatLon; best: { score: number } };

/** Which of the pair's two cities a guess is too close to, if either. Rounded as a player would see it. */
export function tooCloseTo<T extends LatLon>({ a, b }: { a: T; b: T }, city: LatLon): T | undefined {
  return [a, b].find((end) => Math.round(distanceMiles(end, city)) <= config.scoring.tooClose.miles);
}

/**
 * Grades a raw score against what its pair allows. Matching the best big city always earns matchScore, the lowest
 * eagle, and beating it earns more, up to the maximum for a perfect guess. Lesser guesses stay below nearScore: on a
 * hard pair they are raised in proportion, and on an easy one only scores near the top are squeezed to fit.
 */
export function gradeFor(best: number, raw: number): number {
  const { matchScore, nearScore, keepBelow, rarityBonus } = config.scoring;
  if (raw === best) return matchScore;
  if (raw < best) {
    const grade = best <= nearScore ? (raw / best) * nearScore
      : raw <= keepBelow ? raw
      : keepBelow + ((raw - keepBelow) * (nearScore - keepBelow)) / (best - keepBelow);
    return Math.min(Math.round(grade), nearScore - 1);
  }
  const max = 100 * (1 + rarityBonus);
  return Math.round(matchScore + ((max - matchScore) * (raw - best)) / (max - best));
}

/** The score a player sees: how good a city is for this particular pair. */
export function scoreRound(round: Round, city: (LatLon & { population: number }) | null): Guess {
  if (!city) return { perp: 0, par: 0, score: 0 };
  const guess = scoreGuess(makeRoute(round.a, round.b), city);
  const score = gradeFor(round.best.score, guess.score);
  if (tooCloseTo(round, city)) return { ...guess, score: Math.round(score * config.scoring.tooClose.keeps) };
  // Rounded as the player sees them, so "50 mi" always counts.
  const near = [guess.perp, guess.par].every((miles) => Math.round(miles) <= config.scoring.sureEagleMiles);
  return { ...guess, score: near ? Math.max(score, config.scoring.matchScore) : score };
}

export const bestScore = (round: Round) => gradeFor(round.best.score, round.best.score);

export function levelFor(score: number): Level {
  return config.levels.findLast((level) => score >= level.min) ?? config.levels[0];
}

export const isRareFind = ({ score, city }: { score: number; city: { population: number } | null }) =>
  !!city && score >= config.rareFind.minScore && city.population <= config.rareFind.maxPopulation;

/** The day's bird goes by the average round score, rounded to a whole number. It is a little kinder than a single round. */
export function dayLevel(scores: readonly number[]): Level {
  const total = scores.reduce((sum, s) => sum + s, 0);
  const average = Math.round(total / scores.length);
  return config.levels.findLast((level) => average >= level.dayMin) ?? config.levels[0];
}
