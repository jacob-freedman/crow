/**
 * Builds public/data/cities.json from GeoNames, checked against the US Census.
 *
 * GeoNames mixes neighborhoods, duplicates and wrong populations in with real places, so a record is
 * kept only if the Census knows a place of that name nearby. Writes data/city-report.md for review.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../src/config.ts';
import { foldName } from '../src/names.ts';
import { distanceMiles } from '../src/scoring.ts';
import type { City, CityRow } from '../src/types.ts';
import { paths } from './paths.ts';

/** Historical, abandoned and destroyed places. */
const DROPPED_TYPES = new Set(['PPLH', 'PPLQ', 'PPLW']);
/** "Section of a populated place". Mostly neighborhoods, but also real cities such as Beverly Hills, CA. */
const SECTION = 'PPLX';
const EXCLUDED_STATES = new Set(['AK', 'HI', 'PR']);

interface Raw extends City {
  type: string;
  altNames: string[];
}

interface CensusPlace {
  geoid: string;
  label: string;
  state: string;
  lat: number;
  lon: number;
  radius: number;
  /** Incorporated places and CDPs, as opposed to New England towns and townships. */
  isPlace: boolean;
  population?: number;
  source: 'estimate' | 'survey';
  exact: string;
  variants: string[];
}

interface Kept {
  raw: Raw;
  place: CensusPlace;
}

const lines = (file: string, encoding: BufferEncoding = 'utf8') =>
  readFileSync(file, encoding).split(/\r?\n/).filter(Boolean);
const count = (n: number) => n.toLocaleString('en-US');
const title = (c: { name: string; state: string }) => `${c.name}, ${c.state}`;

// ---------- Load ----------

function loadGeoNames(): { places: Raw[]; droppedByType: Raw[] } {
  const dropped: Record<string, string> = JSON.parse(readFileSync(paths.droppedRecords, 'utf8'));
  const places: Raw[] = [];
  const droppedByType: Raw[] = [];
  for (const line of lines(paths.geonames)) {
    const f = line.split('\t');
    if (f[8] !== 'US' || EXCLUDED_STATES.has(f[10]!) || f[0]! in dropped) continue;
    const raw: Raw = {
      id: Number(f[0]),
      name: f[1]!.replace(/\(.*\)/, '').trim(),
      state: f[10]!,
      lat: Number(f[4]),
      lon: Number(f[5]),
      population: Number(f[14]),
      aliases: [],
      type: f[7]!,
      altNames: f[3]!.split(',').filter((n) => /^[\x20-\x7e]+$/.test(n)),
    };
    (DROPPED_TYPES.has(raw.type) ? droppedByType : places).push(raw);
  }
  return { places, droppedByType };
}

function loadPopulations() {
  const estimates = new Map<string, number>();
  for (const line of lines(paths.censusEstimates, 'latin1').slice(1)) {
    const f = line.match(/("[^"]*"|[^,]*)(,|$)/g)!.map((x) => x.replace(/,$/, ''));
    // 162 is an incorporated place; the last estimate column is 2024.
    if (f[0] === '162') estimates.set(f[1]! + f[3]!, Number(f[15]));
  }
  const survey = new Map<string, number>();
  for (const line of lines(paths.censusSurvey)) {
    const [id, value] = line.split('|');
    if (/^(160|060)0000US/.test(id!)) survey.set(id!.slice(9), Number(value));
  }
  return { estimates, survey };
}

const SUFFIX =
  /( \(balance\)| city and borough| consolidated government| unified government| metropolitan government| metro government| metro township| urban county| charter township| township| municipality| plantation| borough| village| city| town| CDP| gore)$/;

function censusNames(label: string) {
  let name = label.replace(' (balance)', '');
  name = name.replace(SUFFIX, '');
  const variants = new Set<string>();
  const inner = name.match(/^(.*) \((.*)\)$/); // San Buenaventura (Ventura)
  if (inner) for (const n of [inner[1]!, inner[2]!]) variants.add(foldName(n));
  if (/government|County|\(balance\)|urban county/.test(label)) variants.add(foldName(name.split(/[-/]/)[0]!));
  variants.add(foldName(name.replace(/ (Town|City|Township|Island)$/, '')));
  const exact = foldName(name);
  variants.delete(exact);
  return { exact, variants: [...variants] };
}

function loadCensusPlaces(): CensusPlace[] {
  const { estimates, survey } = loadPopulations();
  const load = (file: string, isPlace: boolean) => {
    const [header, ...rows] = lines(file).map((l) => l.split('\t').map((x) => x.trim()));
    const col = Object.fromEntries(header!.map((h, i) => [h, i]));
    return rows.flatMap((f): CensusPlace[] => {
      const label = f[col.NAME!]!;
      const state = f[col.USPS!]!;
      // CCDs are statistical areas, not places anyone lives in by name.
      if (EXCLUDED_STATES.has(state) || label.endsWith(' CCD')) return [];
      // N marks a government that no longer exists, such as Louisville before its merger.
      if (f[col.FUNCSTAT!] === 'N') return [];
      const geoid = f[col.GEOID!]!;
      const area = Number(f[col.ALAND_SQMI!]) + Number(f[col.AWATER_SQMI!]);
      const estimate = estimates.get(geoid);
      return [{
        geoid, label, state, isPlace,
        lat: Number(f[col.INTPTLAT!]),
        lon: Number(f[col.INTPTLONG!]),
        radius: config.census.matchBaseMiles + config.census.matchAreaFactor * Math.sqrt(area),
        population: estimate ?? survey.get(geoid),
        source: estimate === undefined ? 'survey' : 'estimate',
        ...censusNames(label),
      }];
    });
  };
  return [...load(paths.gazetteerPlaces, true), ...load(paths.gazetteerTowns, false)];
}

// ---------- Match ----------

function matchToCensus(places: Raw[], census: CensusPlace[]) {
  const index = (keys: (p: CensusPlace) => string[], isPlace: boolean) => {
    const map = new Map<string, CensusPlace[]>();
    for (const p of census) {
      if (p.isPlace !== isPlace) continue;
      for (const key of keys(p)) {
        const k = `${p.state}|${key}`;
        map.set(k, [...(map.get(k) ?? []), p]);
      }
    }
    return map;
  };
  const exact = (r: Raw) => [foldName(r.name)];
  const loose = (r: Raw) => [foldName(r.name), foldName(r.name.replace(/^City of | (City|Township)$/g, ''))];
  const alternate = (r: Raw) => r.altNames.map(foldName);
  const either = (p: CensusPlace) => [p.exact, ...p.variants];

  // Strictest first. Each Census place can be claimed once, which removes duplicates.
  const exactPlaces = index((p) => [p.exact], true);
  const passes = [
    { map: exactPlaces, keys: exact },
    { map: index(either, true), keys: loose },
    { map: index(either, false), keys: loose },
    { map: index(either, true), keys: alternate },
    { map: exactPlaces, keys: exact, sections: true },
  ];

  const kept: Kept[] = [];
  const claimed = new Set<string>();
  let left = places;
  for (const { map, keys, sections = false } of passes) {
    const pairs = left.filter((raw) => (raw.type === SECTION) === sections).flatMap((raw) =>
      [...new Set(keys(raw))]
        .flatMap((k) => map.get(`${raw.state}|${k}`) ?? [])
        .map((place) => ({ raw, place, miles: distanceMiles(raw, place) }))
        .filter(({ place, miles }) => miles <= place.radius),
    );
    pairs.sort((x, y) => x.miles - y.miles);
    const done = new Set<number>();
    for (const { raw, place } of pairs) {
      if (done.has(raw.id) || claimed.has(place.geoid)) continue;
      done.add(raw.id);
      claimed.add(place.geoid);
      kept.push({ raw, place });
    }
    left = left.filter((r) => !done.has(r.id));
  }
  return { kept, unmatched: left, claimed };
}

// ---------- Build ----------

const { places, droppedByType } = loadGeoNames();
const census = loadCensusPlaces();
const { kept, unmatched, claimed } = matchToCensus(places, census);

const corrected: { city: City; from: number; label: string }[] = [];
let cities: City[] = kept.map(({ raw, place }) => {
  const { type: _type, altNames: _altNames, ...city } = raw;
  // Follow the Census spelling, so St. Paul and Port St. Lucie match St. Louis.
  if (/\bSt\. /.test(place.label)) city.name = city.name.replace(/\bSaint /, 'St. ');
  const official = place.population;
  if (official) {
    const tolerance = place.source === 'estimate' ? config.census.estimateTolerance : config.census.surveyTolerance;
    const ratio = city.population / official;
    // A township figure covers more than the place itself, so it only ever caps the population.
    if (ratio > tolerance || (place.isPlace && ratio < 1 / tolerance)) {
      corrected.push({ city, from: city.population, label: place.label });
      city.population = official;
    }
  }
  return city;
});
const top500 = new Set([...cities].sort((a, b) => b.population - a.population).slice(0, 500).map((c) => c.id));
cities = cities.filter((c) => c.population >= config.cities.minPopulation);

// Two places with one name in one state can't be told apart in the list, so keep the larger.
cities.sort((a, b) => b.population - a.population);
const seen = new Map<string, City>();
const sameName: [City, City][] = [];
cities = cities.filter((c) => {
  const key = `${c.state}|${foldName(c.name)}`;
  const larger = seen.get(key);
  if (larger) sameName.push([larger, c]);
  else seen.set(key, c);
  return !larger;
});

const twins: [City, City][] = [];
const byPopulation = Map.groupBy(cities, (c) => c.population);
for (const group of byPopulation.values()) {
  group.forEach((a, i) => {
    for (const b of group.slice(i + 1)) {
      if (distanceMiles(a, b) <= config.census.duplicateMiles) twins.push([a, b]);
    }
  });
}

const aliases: Record<string, string[]> = JSON.parse(readFileSync(paths.aliases, 'utf8'));
const byTitle = new Map(cities.map((c) => [title(c), c]));
const badAliases = Object.keys(aliases).filter((key) => !byTitle.has(key));
for (const [key, names] of Object.entries(aliases)) byTitle.get(key)?.aliases.push(...names);

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;
const rows = cities.map((c): CityRow => {
  const lat = round4(c.lat);
  const lon = round4(c.lon);
  return c.aliases.length
    ? [c.id, c.name, c.state, lat, lon, c.population, c.aliases]
    : [c.id, c.name, c.state, lat, lon, c.population];
});
mkdirSync(dirname(paths.cities), { recursive: true });
writeFileSync(paths.cities, `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);

// ---------- Report ----------

const missing = census
  .filter((p) => p.isPlace && !claimed.has(p.geoid) && (p.population ?? 0) >= 10_000)
  .sort((a, b) => b.population! - a.population!);
const big = (list: Raw[]) => list.filter((r) => r.population >= 1000).sort((a, b) => b.population - a.population);
const bigUnmatched = big(unmatched.filter((r) => r.type !== SECTION));
const sections = big(unmatched.filter((r) => r.type === SECTION));
const topCorrected = corrected
  .filter((x) => top500.has(x.city.id))
  .sort((a, b) => b.city.population - a.city.population);
const table = (head: string[], body: (string | number)[][]) =>
  [head, head.map(() => '---'), ...body].map((r) => `| ${r.join(' | ')} |`).join('\n');

const report = `# City list report

Generated by \`npm run data:cities\`. ${count(cities.length)} places kept.

- Dropped as neighborhoods: ${count(sections.length)}
- Dropped as historical or abandoned places: ${count(big(droppedByType).length)}
- Dropped because the Census has no place of that name nearby: ${count(bigUnmatched.length)}
- Dropped because a larger place in the same state has the same name: ${count(sameName.length)}
- Populations corrected from the Census: ${count(corrected.length)}, of which ${topCorrected.length} are in the largest 500
- Nearby pairs with identical populations left to review: ${twins.length}
${badAliases.length ? `- **Aliases that match no city:** ${badAliases.join('; ')}\n` : ''}
## Nearby places with identical populations

${table(['Place', 'Place', 'Population'], twins.map(([a, b]) => [title(a), title(b), count(a.population)]))}

## Largest 500: populations corrected

${table(['City', 'GeoNames', 'Census'], topCorrected.map((x) => [title(x.city), count(x.from), count(x.city.population)]))}

## No matching Census place (first 200)

${table(['Record', 'GeoNames population'], bigUnmatched.slice(0, 200).map((r) => [title(r), count(r.population)]))}

## Census places over 10,000 with no GeoNames record

${table(['Place', 'Population'], missing.map((p) => [`${p.label}, ${p.state}`, count(p.population!)]))}

## Same name in the same state (smaller one dropped)

${table(['Name', 'Kept', 'Dropped'], sameName.map(([a, b]) => [title(a), count(a.population), count(b.population)]))}
`;
writeFileSync(paths.cityReport, report);
console.log(report.split('\n## ')[0]);
