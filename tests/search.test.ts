import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { paths } from '../scripts/paths.ts';
import { createSearch } from '../src/search.ts';
import { cityFromRow, type CityRow } from '../src/types.ts';

const search = createSearch((JSON.parse(readFileSync(paths.cities, 'utf8')) as CityRow[]).map(cityFromRow));
const top = (query: string) => search(query).slice(0, 1).map((c) => `${c.name}, ${c.state}`)[0];

it.each([
  ['springfield il', 'Springfield, IL'],
  ['springfield, illinois', 'Springfield, IL'],
  ['Springfield, Ill', 'Springfield, IL'],
  ['saint louis', 'St. Louis, MO'],
  ['st louis', 'St. Louis, MO'],
  ['ST. LOU', 'St. Louis, MO'],
  ['ft worth', 'Fort Worth, TX'],
  ['nyc', 'New York City, NY'],
  ['LA', 'Los Angeles, CA'],
  ['kansas city', 'Kansas City, MO'],
  ['kansas city ks', 'Kansas City, KS'],
  ['washington dc', 'Washington, DC'],
  ['canon city', 'Cañon City, CO'],
  ['charleston west virginia', 'Charleston, WV'],
  ['wich', 'Wichita, KS'],
])('%s finds %s', (query, expected) => expect(top(query)).toBe(expected));

it('waits for three letters', () => {
  expect(search('wi')).toEqual([]);
  expect(search('')).toEqual([]);
  expect(search('wic').length).toBeGreaterThan(0);
});
