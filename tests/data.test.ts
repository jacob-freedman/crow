/** Checks the generated files against the plan's rules, without using the generator's own checks. */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distanceMiles, makeRoute, scoreGuess, tooCloseTo } from '../src/scoring.ts';
import { cityFromRow, type CityRow, type Puzzle } from '../src/types.ts';
import { paths } from '../scripts/paths.ts';

const cities = (JSON.parse(readFileSync(paths.cities, 'utf8')) as CityRow[]).map(cityFromRow);
const find = (name: string, state: string) => cities.filter((c) => c.name === name && c.state === state);
const puzzles = readdirSync(paths.puzzles)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(paths.puzzles + f, 'utf8')) as Puzzle);

describe('city list', () => {
  it('covers the contiguous states and DC only', () => {
    const states = new Set(cities.map((c) => c.state));
    expect(states.size).toBe(49);
    for (const s of ['AK', 'HI', 'PR']) expect(states.has(s)).toBe(false);
  });

  it('has unique ids and unique names within a state', () => {
    expect(new Set(cities.map((c) => c.id)).size).toBe(cities.length);
    expect(new Set(cities.map((c) => `${c.name}|${c.state}`)).size).toBe(cities.length);
    expect(Math.min(...cities.map((c) => c.population))).toBeGreaterThanOrEqual(1000);
  });

  it.each([
    ['San Francisco', 'CA'], ['Louisville', 'KY'], ['Lexington', 'KY'], ['Nashville', 'TN'], ['Boise', 'ID'],
    ['Beverly Hills', 'CA'], ['St. Paul', 'MN'], ['Port St. Lucie', 'FL'], ['Ellsworth', 'KS'], ['Rio Rancho', 'NM'],
  ])('keeps %s, %s', (name, state) => expect(find(name, state)).toHaveLength(1));

  it.each([
    ['Enchanted Hills', 'NM'], ['Meads', 'KY'], ['Tempe Junction', 'AZ'], ['New South Memphis', 'TN'], ['Brooklyn', 'NY'],
  ])('drops %s, %s', (name, state) => expect(find(name, state)).toHaveLength(0));
});

describe('puzzles', () => {
  it('covers at least a year of consecutive days', () => {
    expect(puzzles.length).toBeGreaterThanOrEqual(365);
    puzzles.forEach((p, i) => {
      expect(p.number).toBe(i + 1);
      expect(Date.parse(p.date) - Date.parse(puzzles[0]!.date)).toBe(i * 86_400_000);
    });
  });

  it('meets the rules for each day', () => {
    for (const { date, rounds } of puzzles) {
      const best = rounds.map((r) => r.best.score);
      expect(rounds, date).toHaveLength(5);
      expect(best[0], date).toBeGreaterThanOrEqual(100);
      expect(Math.min(best[1]!, best[2]!), date).toBeGreaterThanOrEqual(90);
      expect(Math.min(best[3]!, best[4]!), date).toBeGreaterThanOrEqual(55);
      expect(Math.min(best[3]!, best[4]!), date).toBeLessThan(111);
      expect(new Set(rounds.flatMap((r) => [r.a.id, r.b.id])).size, date).toBe(10);
      expect(rounds.filter((r) => r.miles < 900).length, date).toBeGreaterThanOrEqual(2);
      expect(rounds.filter((r) => r.miles > 1500).length, date).toBeGreaterThanOrEqual(1);
      for (const r of rounds) {
        expect(distanceMiles(r.a, r.b), date).toBeGreaterThanOrEqual(300);
        expect(r.topTown.score, date).toBeGreaterThan(r.best.score);
        expect(tooCloseTo(r, r.best), date).toBeUndefined();
        expect(tooCloseTo(r, r.topTown), date).toBeUndefined();
      }
    }
  });

  it('does not repeat pairs within a year or best cities within 14 days', () => {
    const pairs = new Map<string, number>();
    const bests = new Map<number, number>();
    puzzles.forEach((p, day) => {
      for (const r of p.rounds) {
        const key = [r.a.id, r.b.id].sort().join('-');
        expect(day - (pairs.get(key) ?? -Infinity), key).toBeGreaterThan(365);
        expect(day - (bests.get(r.best.id) ?? -Infinity), r.best.name).toBeGreaterThan(14);
        pairs.set(key, day);
        bests.set(r.best.id, day);
      }
    });
  });

  it('names the true best big city in the first 30 days', () => {
    const big = cities.filter((c) => c.population >= 100_000);
    for (const r of puzzles.slice(0, 30).flatMap((p) => p.rounds)) {
      const route = makeRoute(r.a, r.b);
      const top = Math.max(
        ...big.filter((c) => c.id !== r.a.id && c.id !== r.b.id).map((c) => scoreGuess(route, c).score),
      );
      expect(r.best.score).toBe(top);
      expect(scoreGuess(route, r.best).score).toBe(top);
      expect(scoreGuess(route, r.topTown).score).toBe(r.topTown.score);
    }
  });
});
