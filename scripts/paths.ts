import { fileURLToPath } from 'node:url';

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

export const paths = {
  raw: root('data/raw/'),
  geonames: root('data/raw/cities500.txt'),
  censusEstimates: root('data/raw/sub-est2024.csv'),
  censusSurvey: root('data/raw/acsdt5y2023-b01003.dat'),
  gazetteerPlaces: root('data/raw/2024_Gaz_place_national.txt'),
  gazetteerTowns: root('data/raw/2024_Gaz_cousubs_national.txt'),
  aliases: root('data/aliases.json'),
  droppedRecords: root('data/dropped-records.json'),
  cities: root('public/data/cities.json'),
  cityReport: root('data/city-report.md'),
  puzzles: root('public/puzzles/'),
  puzzleSummary: root('data/puzzle-summary.md'),
  thumbnail: root('public/thumbnail.jpg'),
};
