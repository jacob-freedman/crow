/** Downloads the raw GeoNames and US Census files into data/raw. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { paths } from './paths.ts';

const census = 'https://www2.census.gov';
const sources = [
  'https://download.geonames.org/export/dump/cities500.zip',
  `${census}/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv`,
  `${census}/programs-surveys/acs/summary_file/2023/table-based-SF/data/5YRData/acsdt5y2023-b01003.dat`,
  `${census}/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip`,
  `${census}/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_cousubs_national.zip`,
];

mkdirSync(paths.raw, { recursive: true });
for (const url of sources) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const file = paths.raw + basename(url);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  if (file.endsWith('.zip')) {
    execFileSync('unzip', ['-oq', file, '-d', paths.raw]);
    rmSync(file);
  }
  console.log(`Fetched ${basename(url)}`);
}
