import { nameKeys, plainName } from './names.ts';
import type { City } from './types.ts';

const STATES = {
  AL: 'Alabama', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
const stateKeys = Object.entries(STATES).map(([code, name]) => ({ code, name: plainName(name) }));

const MIN_LETTERS = 3;
const MAX_RESULTS = 30;

/** Ways to read the query: all of it as a name, or a name followed by a state. */
function readQuery(query: string) {
  const words = query.trim().split(/[\s,]+/).filter(Boolean);
  const readings: { name: string; states?: Set<string> }[] = [{ name: plainName(query) }];
  for (let n = 1; n <= 3 && n < words.length; n++) {
    const typed = plainName(words.slice(-n).join(''));
    if (typed.length < 2) continue;
    const states = stateKeys.filter((s) => s.code.toLowerCase() === typed || s.name.startsWith(typed));
    if (states.length) {
      readings.push({ name: plainName(words.slice(0, -n).join('')), states: new Set(states.map((s) => s.code)) });
    }
  }
  return readings;
}

export function createSearch(cities: City[]) {
  const index = cities.map((city) => ({ city, keys: [city.name, ...city.aliases].flatMap(nameKeys) }));

  /** Exact names first, then by population. */
  return (query: string): City[] => {
    const readings = readQuery(query).filter((r) => r.name);
    const letters = plainName(query).length;
    const found: { city: City; exact: boolean }[] = [];
    for (const { city, keys } of index) {
      let match = false;
      let exact = false;
      for (const { name, states } of readings) {
        if (states && !states.has(city.state)) continue;
        for (const key of keys) {
          if (key === name) exact = true;
          else if (letters >= MIN_LETTERS && key.startsWith(name)) match = true;
        }
      }
      // Two letters are enough only for exact short names such as "LA".
      if (exact || match) found.push({ city, exact });
    }
    return found
      .sort((a, b) => Number(b.exact) - Number(a.exact) || b.city.population - a.city.population)
      .slice(0, MAX_RESULTS)
      .map((f) => f.city);
  };
}
