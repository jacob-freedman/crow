export interface City {
  /** GeoNames id, stable across data rebuilds. */
  id: number;
  name: string;
  state: string;
  lat: number;
  lon: number;
  population: number;
  aliases: string[];
}

/** One row of public/data/cities.json. Aliases are left off when there are none. */
export type CityRow = [
  id: number, name: string, state: string, lat: number, lon: number, population: number, aliases?: string[],
];

export type PuzzleCity = Omit<City, 'aliases'>;
export type ScoredCity = PuzzleCity & { score: number };

export interface PuzzleRound {
  a: PuzzleCity;
  b: PuzzleCity;
  miles: number;
  /** Highest-scoring city over the big-city threshold. */
  best: ScoredCity;
  /** The largest smaller town that beats it, and so earns an eagle. */
  topTown: ScoredCity;
}

export interface Puzzle {
  number: number;
  date: string;
  rounds: PuzzleRound[];
}

export function cityFromRow([id, name, state, lat, lon, population, aliases = []]: CityRow): City {
  return { id, name, state, lat, lon, population, aliases };
}
