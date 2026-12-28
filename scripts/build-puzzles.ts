/**
 * Writes one puzzle file per day and a readable summary.
 *
 *   npm run puzzles                                 rebuild every day
 *   npm run puzzles -- --keep 6                     rebuild, but leave the first 6 days' pairs as they are
 *   npm run puzzles -- --replace 2027-01-14/3 [...] draw a new route for round 3 of that day only
 *   npm run puzzles -- --replace 2027-01-14 [...]   draw five new routes for that day
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { config } from '../src/config.ts';
import { cityFromRow, type CityRow, type Puzzle, type PuzzleCity, type PuzzleRound } from '../src/types.ts';
import { paths } from './paths.ts';
import { buildRoute, findRoutes, routeKey } from './routes.ts';

const rules = config.puzzles;
const ATTEMPTS_PER_DAY = 20_000;
const MAX_RUNS = 50;
const DAY_MS = 86_400_000;

const dateOf = (index: number) =>
  new Date(Date.parse(`${rules.firstDate}T00:00:00Z`) + index * DAY_MS).toISOString().slice(0, 10);

/** mulberry32: small, seeded, and the same on every machine. */
function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Days = (PuzzleRound[] | undefined)[];

interface Replacement {
  /** Rounds to leave as they are. */
  keep: (PuzzleRound | undefined)[];
  /** Pairs not to draw again. */
  banned: string[];
}

/**
 * Picks five routes for one day that respect every other day already chosen.
 * Returns undefined if it can't find any.
 */
function drawDay(day: number, days: Days, routes: PuzzleRound[], random: () => number, replacement?: Replacement) {
  const keep = replacement?.keep ?? [];
  const usedPairs = new Set(replacement?.banned);
  const usedBest = new Set<number>();
  const uses = new Map<number, number>();
  const use = (id: number) => uses.set(id, (uses.get(id) ?? 0) + 1);
  days.forEach((rounds, other) => {
    if (!rounds || other === day) return;
    for (const r of rounds) {
      if (Math.abs(other - day) <= rules.pairGapDays) usedPairs.add(routeKey(r));
      if (Math.abs(other - day) <= rules.bestCityGapDays) usedBest.add(r.best.id);
      use(r.a.id);
      use(r.b.id);
    }
  });

  const open = routes.filter((r) => !usedPairs.has(routeKey(r)) && !usedBest.has(r.best.id));
  // Best cities can't repeat within the gap, so supply lasts only if the cities with the most unused
  // routes are drawn first. Using up the rare ones early would leave days with nothing to choose from.
  // Endpoints that have come up less often are favored, for variety.
  const isLong = (r: PuzzleRound) => r.miles > rules.longRouteMiles;
  const unused = new Map<number, number>();
  for (const r of routes) if (!usedPairs.has(routeKey(r))) unused.set(r.best.id, (unused.get(r.best.id) ?? 0) + 1);
  const weight = (r: PuzzleRound) => {
    const n = (id: number) => 1 + (uses.get(id) ?? 0);
    return unused.get(r.best.id)! / (n(r.a.id) * n(r.b.id));
  };
  const makePool = (list: PuzzleRound[]) => {
    let total = 0;
    return list.map((route) => ({ route, upTo: (total += weight(route)) }));
  };
  // Round 5 is always a hard one, which guarantees the day has one.
  const pools = rules.rounds.map(({ min }, i) => {
    const max = i === rules.rounds.length - 1 ? rules.hardBelow : Infinity;
    const fits = open.filter((r) => r.best.score >= min && r.best.score < max);
    return { long: makePool(fits.filter(isLong)), other: makePool(fits.filter((r) => !isLong(r))) };
  });

  for (let attempt = 0; attempt < ATTEMPTS_PER_DAY; attempt++) {
    const rounds: PuzzleRound[] = [];
    const cities = new Set<number>();
    const best = new Set<number>();
    // Exactly one long route a day, in any round.
    const keptLong = keep.findIndex((r) => r && isLong(r));
    const longRound = keptLong >= 0 ? keptLong : Math.floor(random() * pools.length);
    for (const [i, { long, other }] of pools.entries()) {
      const pool = i === longRound ? long : other;
      const target = random() * (pool.at(-1)?.upTo ?? 0);
      const kept = keep[i];
      const pick = kept ?? pool.find((p) => p.upTo > target)?.route;
      if (!pick || cities.has(pick.a.id) || cities.has(pick.b.id) || best.has(pick.best.id)) break;
      cities.add(pick.a.id).add(pick.b.id);
      best.add(pick.best.id);
      rounds.push(kept || random() < 0.5 ? pick : { ...pick, a: pick.b, b: pick.a });
    }
    if (rounds.length < pools.length) continue;
    if (rounds.filter((r) => r.miles < rules.shortRouteMiles).length < rules.minShortRoutes) continue;
    return rounds;
  }
  return undefined;
}

function writeSummary(puzzles: Puzzle[], routeCount: number) {
  const name = (c: PuzzleCity) => `${c.name}, ${c.state}`;
  const tally = (list: PuzzleCity[]) =>
    [...Map.groupBy(list, name)]
      .map(([key, group]) => [key, group.length] as const)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 15)
      .map(([key, n]) => `${key} (${n})`)
      .join(', ');
  const rounds = puzzles.flatMap((p) => p.rounds);
  const text = `# Puzzle summary

${puzzles.length} days, from ${puzzles[0]!.date} to ${puzzles.at(-1)!.date}, drawn from ${routeCount.toLocaleString('en-US')} usable pairs.

To replace a round you don't like: \`npm run puzzles -- --replace ${puzzles[0]!.date}/3\`. Leave off \`/3\` to redraw the whole day, which often has no valid alternative.

- **Most frequent endpoints:** ${tally(rounds.flatMap((r) => [r.a, r.b]))}
- **Most frequent best cities:** ${tally(rounds.map((r) => r.best))}

${puzzles
  .map(
    (p) => `## #${p.number}: ${p.date}

| Round | Route | Miles | Best city over 100,000 | A town that earns an eagle |
|---|---|---|---|---|
${p.rounds
  .map((r, i) => {
    const miles = Math.round(r.miles).toLocaleString('en-US');
    return `| ${i + 1} | ${name(r.a)} to ${name(r.b)} | ${miles} | ${name(r.best)} (${r.best.score}) | ${name(r.topTown)} (${r.topTown.score}) |`;
  })
  .join('\n')}
`,
  )
  .join('\n')}`;
  writeFileSync(paths.puzzleSummary, text);
}

const cities = (JSON.parse(readFileSync(paths.cities, 'utf8')) as CityRow[]).map(cityFromRow);
const routes = findRoutes(cities);
const file = (date: string) => `${paths.puzzles}${date}.json`;
const [flag, ...targets] = process.argv.slice(2);
const days: Days = [];

if (flag === '--replace' && targets.length) {
  for (let i = 0; i < rules.days; i++) days.push((JSON.parse(readFileSync(file(dateOf(i)), 'utf8')) as Puzzle).rounds);
  for (const target of targets) {
    const [date, round] = target.split('/');
    if (round && !/^[1-5]$/.test(round)) throw new Error(`Round must be 1 to 5 in ${target}`);
    const index = days.findIndex((_, i) => dateOf(i) === date);
    if (index < 0) throw new Error(`${date} is not a puzzle day`);
    const old = days[index]!;
    const keep = old.map((r, i) => (round && i !== Number(round) - 1 ? r : undefined));
    const banned = old.filter((_, i) => !keep[i]).map(routeKey);
    const rounds = drawDay(index, days, routes, Math.random, { keep, banned });
    if (!rounds) {
      throw new Error(`Nothing else fits ${target} without breaking a rule. Nothing was changed. Try another round.`);
    }
    days[index] = rounds;
  }
} else if (flag && flag !== '--keep') {
  throw new Error('Usage: npm run puzzles [-- --replace YYYY-MM-DD[/ROUND] ... | --keep DAYS]');
} else {
  // Pairs stay, but their best answers are worked out again in case scoring has changed.
  const byId = new Map(cities.map((c) => [c.id, c]));
  const kept = Array.from({ length: flag ? Number(targets[0]) : 0 }, (_, i) =>
    (JSON.parse(readFileSync(file(dateOf(i)), 'utf8')) as Puzzle).rounds.map((r) => {
      const route = buildRoute(byId.get(r.a.id)!, byId.get(r.b.id)!, cities);
      if (!route) throw new Error(`${dateOf(i)}: ${r.a.name} to ${r.b.name} is no longer usable`);
      return route;
    }));
  // The rules leave little slack over a full year, so a run can dead-end. If so, start over.
  for (let run = 0; days.length < rules.days; run++) {
    if (run === MAX_RUNS) throw new Error(`No full schedule found in ${MAX_RUNS} runs. Try fewer days.`);
    const random = seededRandom(rules.seed + run);
    days.splice(0, Infinity, ...kept);
    while (days.length < rules.days) {
      const rounds = drawDay(days.length, days, routes, random);
      if (!rounds) break;
      days.push(rounds);
    }
  }
  mkdirSync(paths.puzzles, { recursive: true });
  for (const f of readdirSync(paths.puzzles)) if (/^\d{4}-\d\d-\d\d\.json$/.test(f)) rmSync(paths.puzzles + f);
}

const puzzles = days.map((rounds, i): Puzzle => ({ number: i + 1, date: dateOf(i), rounds: rounds! }));
for (const p of puzzles) writeFileSync(file(p.date), `${JSON.stringify(p)}\n`);
writeSummary(puzzles, routes.length);
console.log(`${puzzles.length} puzzles from ${routes.length} usable pairs. Review ${paths.puzzleSummary}`);
