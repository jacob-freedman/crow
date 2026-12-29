import type { Level } from './config.ts';

export type BirdId = Level['id'];

export const birdColors: Record<BirdId, string> = {
  pigeon: '#7f8b94', turkey: '#7d4526', cardinal: '#cf3527', bluejay: '#2c78d0', eagle: '#926600',
};

/** Flat shapes on a 48 x 48 grid, facing right. One body; each species changes color, crest, tail and markings. */
const BODY = 'M9 31C11 21 20 18 27 18C28 10 40 9 41.5 18C42 31 34 39 23 39C15 39 9 36 9 31Z';
const WING = 'M14 28C20 23 28 24 31 28C28 35 19 36 14 28Z';
const TAIL = 'M14 27L2 32L5 38L18 36Z';
const CREST = 'M28.5 16L27 4L38.5 12Z';
const BEAK = 'M41 15.5L47 19L41 21.5Z';

interface Look {
  body: string;
  wing: string;
  beak: string;
  under?: string;
  over?: string;
  /** Markings that move with the wing. */
  bars?: string;
}

/** The turkey's upright tail. */
const fan = Array.from({ length: 9 }, (_, i) =>
  `<g transform="rotate(${-178 + i * 17} 17 31)"><path d="M17 31L36 27A4.5 4.5 0 0 1 36 35Z" fill="${i % 2 ? '#a5602f' : '#8a4b25'}"/><path d="M33 27.6L36 27A4.5 4.5 0 0 1 36 35L33 34.4Z" fill="#f0c98b"/></g>`,
).join('');

const looks: Record<BirdId, Look> = {
  pigeon: {
    body: '#9aa5ad', wing: '#75818a', beak: '#4b545b',
    under: `<path d="${TAIL}" fill="#75818a"/>`,
    over: '<path d="M28 18C32 21 38 21 41.5 18C41.5 22 41 25 39.5 27C35 27 30 24 28 18Z" fill="#4f9a86"/>',
  },
  turkey: {
    body: '#6d3d22', wing: '#4f2b17', beak: '#e6a23c',
    under: fan,
    over: '<path d="M28.5 18C28 10 40 9 41.5 18C41.5 21 40 23.5 37 24C33 24.5 29 23 28.5 18Z" fill="#8fb4c4"/><path d="M40 20C44.5 21 44 29 41 29.5C38 29 39 24 38 21Z" fill="#d23b2e"/>',
  },
  cardinal: {
    body: '#d8402f', wing: '#a92a1e', beak: '#f0a03a',
    under: `<path d="${TAIL}" fill="#a92a1e"/><path d="${CREST}" fill="#d8402f"/>`,
    over: '<path d="M41.5 14C36 13 35 23 41.3 23.5Z" fill="#2b1a18"/>',
  },
  bluejay: {
    body: '#3c87dc', wing: '#1f5cae', beak: '#26303a',
    under: `<path d="${TAIL}" fill="#1f5cae"/><path d="${CREST}" fill="#3c87dc"/>`,
    over: '<path d="M41.5 20C36 21 31 25 25 39C34 38 41 31 41.5 20Z" fill="#fff"/>',
    bars: '<path d="M18 27.5L20 33M22 26.5L24 33" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
  },
  eagle: {
    body: '#dba520', wing: '#a87410', beak: '#7a4b08',
    // Longer tail, a heavy brow and a hooked beak.
    under: '<path d="M15 26L-2 31L-3 35L1 36L0 40L18 37Z" fill="#a87410"/>',
    over: `<path d="M26 20C28 9 40 8.5 41.5 18C41.5 21 41 23 40 25L36.5 23.5L34 27L31 24L27 26Z" fill="#f7d978"/><path d="M40.8 14.5C44.5 14.3 47 16.5 46 21.5C44.8 19.8 43.3 20 41.3 20.5Z" fill="#7a4b08"/><path d="M33 13.5L39.5 15.2" stroke="#7a4b08" stroke-width="1.6" stroke-linecap="round"/>`,
  },
};

/** The middle of each bird as painted, from tail to beak and crest to feet. */
const middles: Record<BirdId, readonly [number, number]> = {
  pigeon: [24.5, 28.3], turkey: [21.3, 27.3], cardinal: [24.5, 24.5], bluejay: [24.5, 24.5], eagle: [21.6, 28.1],
};

/** How far a bird's middle is from the middle of its usual frame, as a fraction of its size. */
export const offCenter = (id: BirdId) => [(middles[id][0] - 22) / 56, (middles[id][1] - 21) / 56] as const;

/** Birds share one frame, so they stand on the same ground. In a square, each is centered on its own outline instead. */
export function birdSvg(id: BirdId, size = 28, centered = false): string {
  const [x, y] = centered ? middles[id] : [22, 21];
  const { body, wing, beak, under = '', over = '', bars = '' } = looks[id];
  const wingPath = id === 'eagle' ? 'M10 25C18 20 28 23 32 27C28 35 14 38 1 34L7 31.5L2 29.5Z' : WING;
  const folded = `<g class="wing"><path d="${wingPath}" fill="${wing}"/>${bars}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="bird-icon" viewBox="${x - 28} ${y - 25} 56 50" width="${size}" height="${size}" aria-hidden="true">${under}
    <path d="M22 38V44M27 38V44" stroke="${beak}" stroke-width="1.8" stroke-linecap="round"/>
    ${id === 'eagle' ? '' : `<path d="${BEAK}" fill="${beak}"/>`}<path d="${BODY}" fill="${body}"/>${id === 'bluejay' ? folded + over : over + folded}
    <circle cx="36" cy="16.5" r="1.7" fill="${id === 'cardinal' ? '#fff' : '#14202a'}"/></svg>`;
}

export const crowColors = ['#e8862e', '#38a3c7'] as const;

/** A standing crow, facing right. The two wear different things as well as different colors. */
export function crowSvg(which: 0 | 1, size: number): string {
  const color = crowColors[which];
  const wear = which === 0
    ? `<path d="M27 20C31 24 38 24 41.5 21L41 25.5C36 28 30 27 26 23.5Z" fill="${color}"/><path d="M29 24L26 33L31 33L32 25Z" fill="${color}"/>`
    : `<path d="M26.5 11.5L41 9L41.5 11L27 13.7Z" fill="${color}"/><path d="M29.5 11L28.5 4.5L37.5 3L38.5 9.5Z" fill="${color}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -4 56 50" width="${size}" height="${size}">
    <path d="${TAIL}" fill="#1d2630"/><path d="M22 38V45M27 38V45" stroke="#5b4a3c" stroke-width="1.8" stroke-linecap="round"/>
    <path d="${BEAK}" fill="#5f6a73"/><path d="${BODY}" fill="#2c3844"/><path d="${WING}" fill="#1d2630"/>${wear}
    <circle cx="36" cy="16.5" r="2.6" fill="#fff"/><circle cx="36.6" cy="16.5" r="1.4" fill="#14202a"/></svg>`;
}
