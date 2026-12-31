import { config } from './config.ts';

const COUNTED = 'crow-counted';
const PLAYED = 'crow-played';

/**
 * Counts plays with GoatCounter: that a day's puzzle was started or finished, and the first time a browser ever plays.
 * GoatCounter works out the country, browser and system from the request. There are no cookies, and nothing sent can
 * tell one player from another. Its own script is not loaded.
 *
 * Every count stands (ns), because by default GoatCounter takes people on the same Wi-Fi with the same kind of phone
 * for one person. So each browser makes sure here that it counts a day only once.
 */
export function countPlay(what: 'started' | 'finished', date: string) {
  const { site, host } = config.counter;
  // Not local copies, and not automated checks of the live game.
  if (!site || location.hostname !== host || navigator.webdriver) return;
  try {
    const mark = `${date} ${what}`;
    const marks = (localStorage.getItem(COUNTED) ?? '').split(',').filter((m) => m.startsWith(date));
    if (marks.includes(mark)) return;
    localStorage.setItem(COUNTED, [...marks, mark].join(','));
    if (!localStorage.getItem(PLAYED)) {
      localStorage.setItem(PLAYED, 'yes');
      send('new player', site);
    }
  } catch {
    // Blocked storage: count the play anyway.
  }
  send(what, site);
}

function send(what: string, site: string) {
  const query = new URLSearchParams({
    p: what, t: `Crow: ${what}`, e: 'true', ns: 'true', s: String(screen.width), r: document.referrer,
    rnd: Math.random().toString(36).slice(2, 7),
  });
  try {
    navigator.sendBeacon(`https://${site}.goatcounter.com/count?${query}`);
  } catch {
    // Counting must never get in the way of the game.
  }
}
