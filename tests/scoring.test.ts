import { config } from '../src/config.ts';
import { describe, expect, it } from 'vitest';
import { dayLevel, distanceMiles, gradeFor, levelFor, makeRoute, midpoint, rarity, scoreGuess, scoreRound, tooCloseTo } from '../src/scoring.ts';

const at = (lat: number, lon: number) => ({ lat, lon });
const seattle = at(47.60621, -122.33207);
const miami = at(25.77427, -80.19366);
const chicago = at(41.85003, -87.65005);
const newYork = at(40.71427, -74.00597);
const sanFrancisco = at(37.77493, -122.41942);
const dallas = at(32.78306, -96.80667);

// Distances are the plan's. Scores differ from it because the radii grow with the route and bad misses cost less.
describe('plan test cases', () => {
  it.each([
    ['Ellsworth', seattle, miami, 38.73056, -98.22811, 3057, 5.3, 12.5, 200, 'Eagle'],
    ['Wichita', seattle, miami, 37.69224, -97.33754, 396119, 25.4, 68.4, 113, 'Blue jay'],
    ['Topeka', seattle, miami, 39.04833, -95.67804, 125963, 103.2, 86.0, 110, 'Blue jay'],
    ['Kansas City', seattle, miami, 39.09973, -94.57857, 475378, 141.5, 131.0, 75, 'Cardinal'],
    ['Denver', seattle, miami, 39.73915, -104.9847, 729019, 132.1, 354.1, 52, 'Cardinal'],
    ['Cleveland', chicago, newYork, 41.4995, -81.69541, 365379, 4.0, 47.8, 114, 'Blue jay'],
    ['Flagstaff', sanFrancisco, dallas, 35.19807, -111.65127, 70320, 82.1, 121.8, 106, 'Blue jay'],
  ] as const)('%s', (_name, a, b, lat, lon, population, perp, par, score, bird) => {
    // The result must not depend on which endpoint comes first.
    for (const route of [makeRoute(a, b), makeRoute(b, a)]) {
      const guess = scoreGuess(route, { lat, lon, population });
      expect(Math.abs(guess.perp - perp)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(guess.par - par)).toBeLessThanOrEqual(0.5);
      expect(guess.score).toBe(score);
      expect(levelFor(guess.score).name).toBe(bird);
    }
  });

  it('finds the Seattle to Miami midpoint and distance', () => {
    const m = midpoint(seattle, miami);
    expect(m.lat).toBeCloseTo(38.564, 3);
    expect(m.lon).toBeCloseTo(-98.094, 3);
    expect(Math.abs(distanceMiles(seattle, miami) - 2730.9)).toBeLessThanOrEqual(0.5);
  });
});

describe('radii', () => {
  it('forgives the same miss more on a longer route', () => {
    const widths = [[dallas, at(32.4, -93.7)], [chicago, newYork], [sanFrancisco, dallas], [seattle, miami]] as const;
    const routes = widths.map(([a, b]) => makeRoute(a, b));
    for (let i = 1; i < routes.length; i++) {
      expect(routes[i]!.perpWidth).toBeGreaterThan(routes[i - 1]!.perpWidth);
      expect(routes[i]!.parWidth).toBeGreaterThan(routes[i - 1]!.parWidth);
    }
  });
});

describe('limits', () => {
  it('scores a perfect small town double', () => {
    const m = midpoint(seattle, miami);
    expect(scoreGuess(makeRoute(seattle, miami), { ...m, population: 5000 }).score).toBe(200);
    expect(scoreGuess(makeRoute(seattle, miami), { ...m, population: 2_000_000 }).score).toBe(100);
  });

  it('clamps rarity', () => {
    expect(rarity(8_000_000)).toBe(0);
    expect(rarity(1_000_000)).toBe(0);
    expect(rarity(5000)).toBeCloseTo(1, 10);
    expect(rarity(1000)).toBe(1);
  });

  it('puts level boundaries where the plan does', () => {
    const names = [0, 19, 20, 49, 50, 79, 80, 119, 120, 200].map((s) => levelFor(s).id);
    expect(names).toEqual([
      'pigeon', 'pigeon', 'turkey', 'turkey', 'cardinal', 'cardinal', 'bluejay', 'bluejay', 'eagle', 'eagle',
    ]);
  });

  it('uses the rounded average for the day', () => {
    expect(dayLevel([71, 85, 30, 61, 100]).id).toBe('cardinal'); // 69.4
    expect(dayLevel([71, 85, 30, 61, 101]).id).toBe('bluejay'); // 69.6
  });

  it('gives an eagle for the day for any two eagles, two blue jays and a cardinal', () => {
    const lowest = (id: string) => config.levels.find((l) => l.id === id)!.min;
    expect(dayLevel(['eagle', 'eagle', 'bluejay', 'bluejay', 'cardinal'].map(lowest)).id).toBe('eagle');
    expect(dayLevel([120, 120, 80, 80, 47]).id).toBe('bluejay');
  });
});

describe('allowing for hard pairs', () => {
  it.each([55, 69, 104, 110, 143])('with a best city worth %i', (best) => {
    const grades = Array.from({ length: 201 }, (_, raw) => gradeFor(best, raw));
    expect(grades[0]).toBe(0);
    expect(grades[best]).toBe(120);
    expect(levelFor(grades[best]!).name).toBe('Eagle');
    expect(grades[best - 1]).toBeLessThan(110);
    expect(grades[200]).toBe(200);
    grades.forEach((grade, raw) => {
      if (raw) expect(grade).toBeGreaterThanOrEqual(grades[raw - 1]!);
      if (raw > best) {
        expect(levelFor(grade).name).toBe('Eagle');
        expect(grade).toBeGreaterThan(grades[best]!);
      }
    });
  });

  it('never marks a guess down below 90 because the best city is excellent', () => {
    for (const best of [110, 120, 139, 143]) {
      for (let raw = 0; raw <= 90; raw++) expect(gradeFor(best, raw)).toBeGreaterThanOrEqual(raw);
      expect(gradeFor(best, best - 1)).toBeLessThan(110);
    }
  });

  it('always gives an eagle within 50 miles both along the line and off it', () => {
    const m = midpoint(at(29.42412, -98.49363), at(41.25626, -95.94043));
    const mile = 1 / 69.09;
    let near = 0;
    let far = 0;
    for (let dy = -80; dy <= 80; dy += 10) {
      for (let dx = -80; dx <= 80; dx += 10) {
        const city = { lat: m.lat + dy * mile, lon: m.lon + (dx * mile) / Math.cos((m.lat * Math.PI) / 180), population: 2_000_000 };
        const { perp, par, score } = scoreRound({ a: at(29.42412, -98.49363), b: at(41.25626, -95.94043), best: { score: 180 } }, city);
        if (Math.round(perp) <= 50 && Math.round(par) <= 50) {
          near++;
          expect(levelFor(score).name).toBe('Eagle');
        } else {
          far++;
          expect(score).toBeLessThan(110);
        }
      }
    }
    expect(near).toBeGreaterThan(50);
    expect(far).toBeGreaterThan(50);
  });

  it('gives Tulsa a blue jay between San Antonio and Omaha, where Norman is worth 138', () => {
    const round = { a: at(29.42412, -98.49363), b: at(41.25626, -95.94043), best: { score: 138 } };
    const { score } = scoreRound(round, { ...at(36.154, -95.9928), population: 413066 });
    expect(score).toBe(86);
    expect(levelFor(score).name).toBe('Blue jay');
  });

  it('gives Louisville a blue jay between Oklahoma City and Baltimore, where Evansville is worth 139', () => {
    const round = { a: at(35.46756, -97.51643), b: at(39.29038, -76.61219), best: { score: 139 } };
    const { score } = scoreRound(round, { ...at(38.2542, -85.7594), population: 624444 });
    expect(score).toBe(94);
    expect(levelFor(score).name).toBe('Blue jay');
  });
});

describe('guessing beside one of the two cities', () => {
  // Along the equator, one degree is about 69 miles.
  const round = { a: { lat: 0, lon: 0 }, b: { lat: 0, lon: 10 }, best: { score: 100 } };
  const town = (miles: number, from = 0) => ({ lat: 0, lon: from + miles / 69.09, population: 5_000 });

  it('costs three quarters of the score within 40 miles of either, even right on the line', () => {
    for (const city of [town(10), town(40), town(-39, 10)]) {
      const full = gradeFor(100, scoreGuess(makeRoute(round.a, round.b), city).score);
      expect(scoreRound(round, city).score).toBe(Math.round(full / 4));
    }
    expect(tooCloseTo(round, town(-39, 10))).toBe(round.b);
  });

  it('costs nothing beyond that', () => {
    const city = town(41);
    expect(tooCloseTo(round, city)).toBeUndefined();
    expect(scoreRound(round, city).score).toBe(gradeFor(100, scoreGuess(makeRoute(round.a, round.b), city).score));
  });
});
