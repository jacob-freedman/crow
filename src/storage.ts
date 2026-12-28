import type { Guess } from './scoring.ts';
import type { PuzzleCity } from './types.ts';

export interface SavedGuess extends Guess {
  /** Null when time ran out first. */
  city: PuzzleCity | null;
}
/** Raise this when puzzles or scoring change, so that old rounds are not mixed with new ones. */
const VERSION = 3;

interface Save {
  version: typeof VERSION;
  days: Record<string, SavedGuess[]>;
}

const KEY = 'avio';
/** Used on its own if the browser blocks storage. */
let memory: Save = { version: VERSION, days: {} };

function read(): Save {
  try {
    const save = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Save | null;
    if (save?.version === VERSION && save.days) memory = save;
  } catch {
    // Blocked or unreadable storage: carry on with what is in memory.
  }
  return memory;
}

export const loadDay = (date: string): SavedGuess[] => read().days[date] ?? [];

export function saveDay(date: string, guesses: SavedGuess[]) {
  const save = read();
  save.days[date] = guesses;
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // The round still counts until the page is closed.
  }
}
