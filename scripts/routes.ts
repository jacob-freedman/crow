/** Works out every usable pair of endpoint cities and what the best answers are. */
import { config } from '../src/config.ts';
import { distanceMiles, makeRoute, scoreGuess, tooCloseTo } from '../src/scoring.ts';
import type { City, PuzzleCity, PuzzleRound, ScoredCity } from '../src/types.ts';

export const routeKey = (r: Pick<PuzzleRound, 'a' | 'b'>) => [r.a.id, r.b.id].sort((x, y) => x - y).join('-');

export function findEndpoints(cities: City[]): City[] {
  const { endpointPopulation, endpointSeparationMiles } = config.cities;
  return cities.filter(
    (c) =>
      c.population > endpointPopulation &&
      !cities.some((o) => o.population > c.population && distanceMiles(c, o) < endpointSeparationMiles),
  );
}

const plain = ({ aliases: _aliases, ...city }: City): PuzzleCity => city;

/** Returns undefined if the pair is too short or has no good enough answers. Cities must be sorted by population, largest first. */
export function buildRoute(a: City, b: City, cities: City[]): PuzzleRound | undefined {
  const miles = distanceMiles(a, b);
  if (miles < config.puzzles.minRouteMiles) return undefined;
  const route = makeRoute(a, b);
  let best: ScoredCity | undefined;
  let topTown: ScoredCity | undefined;
  for (const city of cities) {
    if (city.id === a.id || city.id === b.id) continue;
    const isBig = city.population >= config.cities.bigCityPopulation;
    if (!isBig && topTown) break;
    const { score } = scoreGuess(route, city);
    // A city beside one of the two is penalized, so it can't be the answer. Checked last, because it is slow.
    const open = () => !tooCloseTo({ a, b }, city);
    if (isBig && score > (best?.score ?? -1) && open()) best = { ...plain(city), score };
    // Big cities come first in the list, so the best of them is settled by now.
    if (!isBig && score > (best?.score ?? Infinity) && open()) topTown = { ...plain(city), score };
  }
  const lowest = Math.min(...config.puzzles.rounds.map((r) => r.min));
  if (!best || best.score < lowest || !topTown) return undefined;
  return { a: plain(a), b: plain(b), miles: Math.round(miles * 10) / 10, best, topTown };
}

export function findRoutes(cities: City[]): PuzzleRound[] {
  const endpoints = findEndpoints(cities);
  return endpoints.flatMap((a, i) => endpoints.slice(i + 1).flatMap((b) => buildRoute(a, b, cities) ?? []));
}
