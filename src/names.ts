/** Letters and digits only: no accents, case, punctuation or spaces. */
export function plainName(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

const SHORT_FORMS = [['saint', 'st'], ['sainte', 'ste'], ['fort', 'ft'], ['mount', 'mt']] as const;

const swapWords = (name: string, from: 0 | 1) =>
  SHORT_FORMS.reduce((n, pair) => n.replace(new RegExp(`\\b${pair[from]}\\b`, 'gi'), pair[1 - from]!), name);

/** Folds a place name for comparison, so that "Saint Paul" and "St. Paul" are the same. */
export const foldName = (name: string) => plainName(swapWords(name, 0));

/** Every spelling a player might type for a name. */
export const nameKeys = (name: string) => [...new Set([foldName(name), plainName(swapWords(name, 1)), plainName(name)])];
