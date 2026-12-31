import { birdColors, birdSvg, offCenter } from './birds.ts';
import { config, type Level } from './config.ts';
import { countPlay } from './counter.ts';
import { BIRD_SIZE, Globe, type Left } from './globe.ts';
import { addTap, buzz } from './haptics.ts';
import { bestScore, dayLevel, isRareFind, levelFor, scoreRound, tooCloseTo } from './scoring.ts';
import { createSearch } from './search.ts';
import { play, setSound, soundIsOn } from './sound.ts';
import { loadDay, saveDay, type SavedGuess } from './storage.ts';
import { cityFromRow, type City, type CityRow, type Puzzle, type PuzzleCity } from './types.ts';

const app = document.querySelector<HTMLElement>('#app')!;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => app.querySelector<T>(selector)!;
const base = import.meta.env.BASE_URL;
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const full = (c: PuzzleCity) => esc(`${c.name}, ${c.state}`);
const bird = (level: Level) => `<span class="bird" data-bird="${level.id}">${birdSvg(level.id, 28, true)} ${level.name}</span>`;
const star = '<svg class="star" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 1L15.2 8.6L23.5 9.3L17.2 14.7L19.1 22.8L12 18.5L4.9 22.8L6.8 14.7L0.5 9.3L8.8 8.6Z" fill="currentColor"/></svg>';
const upDown = '<svg class="up-down" viewBox="0 0 12 20" width="12" height="20" aria-hidden="true"><path d="M6 2V18M2 6L6 2L10 6M2 14L6 18L10 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const rareTag = `<span class="rare-tag">${star} Rare find</span>`;
const maxScore = Math.round(100 * (1 + config.scoring.rarityBonus));

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json() as Promise<T>;
}

// ---------- Which day ----------

const dayMs = 86_400_000;
const firstDay = Date.parse(config.puzzles.firstDate);

/** The testing page, /unlimited/. It opens any day and saves nothing, so it can't affect the real game. */
const unlimited = 'unlimited' in document.documentElement.dataset;

/** Today's, by the player's own clock. Only the testing page can ask for another, such as ?day=3. */
function puzzleNumber() {
  const now = new Date();
  const today = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - firstDay) / dayMs) + 1;
  const asked = Number(new URLSearchParams(location.search).get('day'));
  const number = unlimited && Number.isInteger(asked) && asked > 0 ? asked : today;
  return Math.min(Math.max(number, 1), config.puzzles.days);
}

const number = puzzleNumber();
const date = new Date(firstDay + (number - 1) * dayMs).toISOString().slice(0, 10);

const citiesReady = getJson<CityRow[]>('data/cities.json').then((rows) => createSearch(rows.map(cityFromRow)));
citiesReady.catch(() => {}); // Reported on the guess screen.
let puzzle: Puzzle;
let guesses: SavedGuess[] = unlimited ? [] : loadDay(date);
/** Where the map was left, so the next round starts from what the player was looking at. */
let left: Left | undefined;

// ---------- Screens ----------

const slot = (score: number) => birdSvg(levelFor(score).id, 28, true);

/** Five squares that fill with the birds earned so far. */
function tracker(done: number) {
  const current = Math.min(guesses.length - (done < guesses.length ? 1 : 0), config.puzzles.rounds.length - 1);
  const earned = guesses.slice(0, done).map((g) => levelFor(g.score).name).join(', ');
  return `<div class="tracker"><span class="sr">Round ${current + 1} of ${config.puzzles.rounds.length}</span>
    <span class="sr" id="earned">${earned ? `. Birds so far: ${earned}` : ''}</span>
    ${config.puzzles.rounds.map((_, i) => `<span class="slot ${i === current ? 'current' : ''} ${i < done ? 'earned' : ''}" ${i < done ? `style="--bird:${birdColors[levelFor(guesses[i]!.score).id]}"` : ''} aria-hidden="true">${i < done ? slot(guesses[i]!.score) : ''}</span>`).join('')}</div>`;
}

/** The scores that earn a bird, such as "20 – 49". */
const range = (level: Level) => {
  const above = config.levels[config.levels.findIndex((l) => l.id === level.id) + 1];
  return `${level.min} – ${above ? above.min - 1 : maxScore}`;
};

const header = (where: string) => `
  <header>
    <h1>${config.gameName}</h1>
    ${where}
    <div class="tools">
      <button type="button" class="quiet" id="sound" aria-label="Sound"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5H7.5L12 5.5V18.5L7.5 14.5H4Z" fill="currentColor"/><path class="waves" d="M15.5 9C17 10.7 17 13.3 15.5 15M18.3 6.5C21.2 9.6 21.2 14.4 18.3 17.5"/><path class="cross" d="M16 9.5L21 14.5M21 9.5L16 14.5"/></svg></button>
      <button type="button" class="quiet" id="help" aria-label="Rules">?</button>
    </div>
  </header>
  <dialog id="help-box">
    <h2>Rules</h2>
    <p>Name a place as close to the midpoint between the two cities as possible. Rarer places earn up to 100% extra.</p>
    <p>Try to stay on the connecting line even if it's not at the midpoint. Places within ${config.scoring.tooClose.miles} miles of either city lose ${Math.round((1 - config.scoring.tooClose.keeps) * 100)}% of their points.</p>
    <ul>${config.levels.map((l) => `<li>${bird(l)} <span>${range(l)}</span></li>`).join('')}</ul>
    <form method="dialog"><button>Got it</button></form>
  </dialog>`;

/** Lets go of a button clicked with a mouse or finger, so that Enter doesn't press it again. */
function releaseMouse(event: MouseEvent) {
  if (event.detail) (event.currentTarget as HTMLElement).blur();
}

function show(html: string, where: string) {
  app.innerHTML = header(where) + html;
  const sound = $('#sound');
  sound.ariaPressed = String(soundIsOn());
  sound.onclick = (event) => {
    releaseMouse(event);
    setSound(!soundIsOn());
    sound.ariaPressed = String(soundIsOn());
    play('home');
  };
  $('#help').onclick = (event) => {
    releaseMouse(event);
    $<HTMLDialogElement>('#help-box').showModal();
  };
  scrollTo(0, 0);
}

/** Shown whenever the page opens with rounds left to play, so the clock never starts before the player is ready. */
function startScreen() {
  const done = guesses.length;
  const total = puzzle.rounds.length;
  show(`
    <main class="guess start">
      <h2 class="day">Day #${number}</h2>
      <p class="intro">${done
        ? `Welcome back. Round ${done + 1} of ${total} is next, and you'll have ${config.timer.seconds} seconds to guess.`
        : `Name a city halfway between two others. There are ${total} rounds, with ${config.timer.seconds} seconds for each.`}</p>
      <div class="clock" style="visibility:hidden"></div>
      <canvas class="scene" role="img" aria-label="Map of the United States with two crows flying around"></canvas>
      <button type="button" id="start">${done ? 'Continue' : 'Start'}</button>
      <h2 class="ranking-title">Scoring</h2>
      <ol class="ranking" aria-label="Birds you can earn, from lowest to highest score">${config.levels.map((l) =>
        `<li><span class="slot earned" style="--bird:${birdColors[l.id]}">${birdSvg(l.id, 42, true)}</span>${l.name}<small>${range(l)}</small></li>`).join('')}</ol>
    </main>`, tracker(done));
  const globe = new Globe($<HTMLCanvasElement>('canvas'));
  addTap($('#start'));
  $('#start').onclick = () => {
    buzz('press');
    if (!unlimited && !guesses.length) countPlay('started', date);
    left = globe.left;
    const from = $('canvas').getBoundingClientRect().top + scrollY;
    guessScreen();
    // The day's number makes way, so the map slides up instead of jumping.
    const moved = from - $('canvas').getBoundingClientRect().top - scrollY;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    $('canvas').animate({ transform: [`translateY(${moved}px)`, 'none'] }, { duration: 550, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
  };
  if (matchMedia('(pointer: fine)').matches) $('#start').focus({ preventScroll: true });
}

/**
 * Scrolls a list with the finger. With its keyboard open, Safari moves the whole page instead of a list inside it, even
 * when the list has further to go, so the style sheet turns that off and this takes its place.
 */
function dragToScroll(list: HTMLElement) {
  /** A finger that moves less than this is a tap. */
  const SLOP = 6;
  /** How long a flick keeps gliding, in milliseconds. */
  const GLIDE = 325;
  let glide = 0;
  let caught = false;
  let dragging = false;
  let from = { y: 0, top: 0 };
  let last = { y: 0, at: 0 };
  let speed = 0;
  list.addEventListener('touchstart', (event) => {
    const y = event.touches[0]!.clientY;
    caught = glide !== 0;
    cancelAnimationFrame(glide);
    glide = 0;
    dragging = false;
    speed = 0;
    from = { y, top: list.scrollTop };
    last = { y, at: event.timeStamp };
  }, { passive: true });
  list.addEventListener('touchmove', (event) => {
    const y = event.touches[0]!.clientY;
    if (!dragging && Math.abs(y - from.y) < SLOP) return;
    if (!dragging) from.y = y;
    dragging = true;
    if (event.cancelable) event.preventDefault();
    list.scrollTop = from.top + from.y - y;
    const ms = Math.max(event.timeStamp - last.at, 1);
    speed = 0.4 * speed + 0.6 * ((last.y - y) / ms);
    last = { y, at: event.timeStamp };
  }, { passive: false });
  list.addEventListener('touchend', (event) => {
    // Lifting the finger after a drag, or to stop a glide, chooses nothing.
    if ((dragging || caught) && event.cancelable) event.preventDefault();
    if (!dragging || event.timeStamp - last.at > 80 || Math.abs(speed) < 0.1) return;
    const start = performance.now();
    const top = list.scrollTop;
    const step = (now: number) => {
      const t = Math.max(now - start, 0);
      list.scrollTop = top + speed * GLIDE * (1 - Math.exp(-t / GLIDE));
      glide = t < GLIDE * 5 && list.isConnected ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  });
  // New suggestions start from the top.
  new MutationObserver(() => {
    cancelAnimationFrame(glide);
    glide = 0;
  }).observe(list, { childList: true });
}

/** Keeps the two cities in the middle of whatever part of the map can be seen. Set by each guess screen. */
let gather = () => {};

function guessScreen() {
  const index = guesses.length;
  // The last bird earned walks along the timer, starting with a pigeon.
  const walker = levelFor(guesses.at(-1)?.score ?? 0).id;
  const round = puzzle.rounds[index]!;
  show(`
    <main class="guess">
      <p class="intro">Name a city halfway between <strong>${full(round.a)}</strong> and <strong>${full(round.b)}</strong>, as the crow flies.</p>
      <div class="clock" role="timer" aria-label="Time left to guess"><span class="time"></span>${birdSvg(walker, 30)}<span class="sr" aria-live="assertive"></span></div>
      <canvas class="scene open ${left ? 'steady' : ''}" tabindex="0" role="img"
        aria-label="Map marking ${full(round.a)} and ${full(round.b)}. Arrow keys move it, plus and minus zoom."></canvas>
      <!-- Safari offers the player's own address wherever it reads the word "city", so the field avoids it. -->
      <form autocomplete="off">
        <input type="search" name="guess-search" role="combobox" aria-label="Your guess" aria-expanded="false" aria-controls="options"
          aria-autocomplete="list" placeholder="Type your guess" autocomplete="off" autocapitalize="words"
          autocorrect="off" spellcheck="false" enterkeyhint="go" />
        <button disabled>Go</button>
      </form>
      <div class="below">
        <ul id="options" role="listbox" aria-label="Matching cities"></ul>
        <p class="status" role="status"></p>
      </div>
    </main>`, tracker(index));

  const globe = new Globe($<HTMLCanvasElement>('canvas'), left);
  globe.showScene([round.a, round.b]);

  const input = $<HTMLInputElement>('input');
  const go = $<HTMLButtonElement>('main form button');
  const list = $('#options');
  const status = $('.status');
  let search: ((query: string) => City[]) | undefined;
  let options: City[] = [];
  let active = -1;
  let chosen: City | undefined;
  const isEndpoint = (c: City) => c.id === round.a.id || c.id === round.b.id;

  const choose = (city: City) => {
    if (isEndpoint(city)) {
      status.textContent = "You can't use either of the two cities.";
      return;
    }
    chosen = city;
    input.value = `${city.name}, ${city.state}`;
    options = [];
    renderOptions();
    gather();
    go.disabled = false;
    globe.hop();
    buzz('choose');
    input.focus();
  };
  const renderOptions = () => {
    list.innerHTML = options
      .map((c, i) => `<li role="option" id="option-${i}" data-index="${i}" aria-selected="${i === active}"
        ${isEndpoint(c) ? 'aria-disabled="true"' : ''}>${full(c)}</li>`)
      .join('');
    input.setAttribute('aria-expanded', String(options.length > 0));
    if (active >= 0) input.setAttribute('aria-activedescendant', `option-${active}`);
    else input.removeAttribute('aria-activedescendant');
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  };
  const update = () => {
    chosen = undefined;
    go.disabled = true;
    active = -1;
    options = search?.(input.value) ?? [];
    list.scrollTop = 0;
    renderOptions();
    const enough = input.value.trim().length >= 3;
    status.textContent = !enough ? '' : !search ? 'Loading cities…' : options.length ? '' : 'No matching city.';
  };

  // With a phone keyboard open, the suggestions lie over the lower part of the map. On a short phone the text box does too.
  gather = () => {
    if (!input.isConnected) return;
    const lifted = keyboard ? Math.max(0, $('canvas').getBoundingClientRect().bottom - input.getBoundingClientRect().top) : 0;
    const list = 100;
    globe.gather(lifted + (keyboard && options.length ? list : 0), lifted + (matchMedia('(pointer: coarse)').matches ? list : 0));
  };
  input.onclick = () => gather();
  input.oninput = () => {
    update();
    gather();
    globe.hop();
  };
  input.onkeydown = (event) => {
    if (!options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length;
      renderOptions();
    } else if (event.key === 'Enter') {
      choose(options[Math.max(active, 0)]!);
    } else if (event.key === 'Escape') {
      options = [];
      renderOptions();
      gather();
    } else return;
    event.preventDefault();
  };
  // A phone opens its keyboard only for a tap it handles itself, so nothing here may intercept that tap. Safari also
  // scrolls the page to a newly selected box, which cuts off the map, unless the box is see-through at that moment.
  input.onfocus = () => {
    if (!matchMedia('(pointer: coarse)').matches) return;
    input.style.opacity = '0';
    setTimeout(() => (input.style.opacity = ''), 30);
    gather();
  };
  dragToScroll(list);
  // Keep the phone keyboard open while a suggestion is tapped.
  list.onmousedown = (event) => event.preventDefault();
  list.onclick = (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (item) choose(options[Number(item.dataset.index)]!);
  };
  addTap(go);
  const submit = (city: PuzzleCity | null) => {
    clock.stop();
    buzz(city ? 'press' : 'timeUp');
    guesses = [...guesses, { city, ...scoreRound(round, city) }];
    if (!unlimited) {
      saveDay(date, guesses);
      if (guesses.length === puzzle.rounds.length) countPlay('finished', date);
    }
    reveal(index, globe);
  };
  const place = ({ aliases: _aliases, ...city }: City): PuzzleCity => city;
  $('main form').onsubmit = (event) => {
    event.preventDefault();
    if (chosen) submit(place(chosen));
  };
  const clock = startClock($('.clock'), () => {
    // A city already picked, or typed out in full, still counts.
    const typed = input.value.trim().toLowerCase();
    const named = options.find((c) => !isEndpoint(c) && [c.name, `${c.name}, ${c.state}`, `${c.name} ${c.state}`].some((n) => n.toLowerCase() === typed));
    const city = chosen ?? named;
    submit(city ? place(city) : null);
  });

  citiesReady.then(
    (ready) => {
      search = ready;
      clock.start();
      if (input.value && !chosen) update();
    },
    () => (status.textContent = 'The city list did not load. Check your connection and reload.'),
  );
  if (matchMedia('(pointer: fine)').matches) input.focus();
}

/** Runs the shrinking bar, then calls done. It waits for the crows to land, and while the rules are open. */
function startClock(bar: HTMLElement, done: () => void) {
  const { seconds, warnAt } = config.timer;
  const { delay, flight, stagger } = config.globe.arrival;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let left = seconds * 1000 + (calm ? 0 : delay + flight + stagger);
  let last = 0;
  let timer = 0;
  let lastTick = Infinity;
  const stop = () => clearInterval(timer);
  const tick = () => {
    if (!bar.isConnected) return stop();
    const now = Date.now();
    if (!$<HTMLDialogElement>('#help-box').open) left -= now - last;
    last = now;
    bar.style.setProperty('--left', String(Math.min(1, Math.max(0, left / (seconds * 1000)))));
    // One tick for each second that remains.
    const second = Math.ceil(left / 1000);
    if (left > 0 && second <= warnAt && second < lastTick) {
      lastTick = second;
      buzz('tick');
    }
    if (left <= warnAt * 1000 && !bar.classList.contains('hurry')) {
      bar.classList.add('hurry');
      bar.querySelector('.sr')!.textContent = `${warnAt} seconds left`;
    }
    if (left <= 0) {
      stop();
      done();
    }
  };
  return {
    start() {
      last = Date.now();
      timer = window.setInterval(tick, 100);
    },
    stop,
  };
}

const mood = ({ cheer }: Level) => (cheer === 0 ? 'glum' : cheer < 0.2 ? 'glum mild' : '');

/** Counts a number up to its value. */
function countUp(el: HTMLElement, value: number) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = String(value);
    return;
  }
  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min(Math.max((now - start) / 700, 0), 1);
    el.textContent = String(Math.round(value * (1 - (1 - t) ** 3)));
    if (t < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Runs once at the next tap or key press, wherever it lands. */
function onSkip(skip: () => void, wait: number): () => void {
  const stop = new AbortController();
  const run = (event: Event) => {
    // Haptics on iPhones click an unseen switch, which isn't the player.
    if (!event.isTrusted) return;
    if (event instanceof KeyboardEvent && (event.repeat || !['Enter', ' ', 'Escape'].includes(event.key))) return;
    event.preventDefault();
    stop.abort();
    skip();
  };
  // Wait a moment, so the tap or key that started the flight doesn't also end it.
  setTimeout(() => {
    if (stop.signal.aborted) return;
    for (const type of ['click', 'keydown']) addEventListener(type, run, { signal: stop.signal, capture: true });
  }, wait);
  return () => stop.abort();
}

/** Plays the reveal on the map already showing. Only what's under it changes. */
function reveal(index: number, globe: Globe) {
  const round = puzzle.rounds[index]!;
  const guess = guesses[index]!;
  const level = levelFor(guess.score);
  const last = index === puzzle.rounds.length - 1;
  const miles = (n: number) => `${Math.round(n)} mi`;
  const { city } = guess;
  const isBest = city?.id === round.best.id;
  const crowded = city && tooCloseTo(round, city);
  const { miles: closest, keeps } = config.scoring.tooClose;
  const main = $('main');
  const map = $('canvas');
  // Before the text box goes, while the page is still tall enough to stay where it is.
  glideToTop();
  $('main form').remove();
  $('.below').remove();
  // Hidden rather than removed, so the map stays put.
  $('.clock').style.visibility = 'hidden';
  main.classList.add('flying');
  main.insertAdjacentHTML('beforeend', `
      <div class="landed ${isRareFind(guess) ? 'rare' : ''}" data-bird="${level.id}" style="--bird:${birdColors[level.id]};--cheer:${level.cheer}">
        ${city && isRareFind(guess) ? `<p class="rare-banner">${rareTag} Only ${city.population.toLocaleString('en-US')} people live in ${esc(city.name)}.</p>` : ''}
        <div class="outcome">
          <div class="big-bird ${mood(level)}">${birdSvg(level.id, 92)}</div>
          <div>
            <h2 tabindex="-1">${city ? full(city) : "Time's up"}</h2>
            <p class="score"><strong>${guess.score}</strong> ${level.name}</p>
          </div>
        </div>
        ${city ? `<p class="facts">${isRareFind(guess) ? '' : `Population ${city.population.toLocaleString('en-US')}<br>`}${miles(guess.perp)} off the line, ${miles(guess.par)} from halfway</p>` : ''}
        ${crowded ? `<p class="penalty">Within ${closest} miles of ${full(crowded)}, so you lose ${Math.round((1 - keeps) * 100)}% of your points.</p>` : ''}
        <p>${isBest ? 'You found the best city over 100,000 people.' : `Best city over 100,000 people: <strong>${full(round.best)}</strong> (${bestScore(round)})`}</p>
        <button type="button" id="next">${last ? 'See results' : 'Next round'}</button>
      </div>`);
  map.setAttribute('aria-label', 'Map showing the route, a flag at the halfway point, and your city if you named one. Arrow keys move it, plus and minus zoom.');

  addTap($('#next'));
  const enter = new AbortController();
  $('#next').onclick = () => {
    enter.abort();
    left = globe.left;
    buzz('press');
    if (last) return finalScreen(true);
    const icon = $('.big-bird').getBoundingClientRect();
    const from = globe.birdSpot ?? ([icon.left + icon.width / 2, icon.top + icon.height / 2] as const);
    guessScreen();
    flyHome(from, index, level);
  };
  $('.big-bird').onclick = () => {
    const icon = $('.big-bird');
    icon.classList.remove('again');
    void icon.offsetWidth;
    icon.classList.add('again');
  };

  // If time ran out mid-word, stray typing shouldn't skip the reveal.
  const cancel = onSkip(() => globe.finish(), city ? 150 : 1000);
  void globe.play({ round, guess }).then(() => {
    cancel();
    if (!globe.isShown) return;
    main.classList.remove('flying');
    const square = app.querySelectorAll<HTMLElement>('.slot')[index]!;
    square.style.setProperty('--bird', birdColors[level.id]);
    square.classList.add('earned');
    // The bird itself flies up when the next round starts. The last one has no next round to do that in.
    if (last) {
      square.innerHTML = slot(guess.score);
      square.classList.add(mood(level) ? 'quiet-fill' : 'filled');
    }
    $('#earned').textContent = `. This round: ${level.name}`;
    // Counting up suits a win. A poor score just appears.
    if (!mood(level)) countUp($('.score strong'), guess.score);
    $('h2[tabindex]').focus({ preventScroll: true });
    // Enter moves on from anywhere, except the press that skipped the flight, a held key, or a button in use.
    addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
      if ($<HTMLDialogElement>('#help-box').open || document.activeElement?.matches('button:focus-visible')) return;
      event.preventDefault();
      $('#next').click();
    }, { signal: enter.signal });
  });
}

/** The bird leaves the map for its square. It flies over the new round, which is already under way. */
function flyHome([x, y]: readonly [number, number], index: number, level: Level) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const icon = app.querySelectorAll<SVGElement>('.slot svg')[index]!;
  const end = icon.getBoundingClientRect();
  // The bird on the map isn't centered in its frame, but the one in the square is.
  const [offX, offY] = offCenter(level.id);
  const dx = end.left + end.width * (0.5 - offX) - x;
  const dy = end.top + end.height * (0.5 - offY) - y;
  const flyer = document.createElement('div');
  flyer.className = 'flyer';
  flyer.ariaHidden = 'true';
  flyer.style.cssText = `left:${x - BIRD_SIZE / 2}px;top:${y - BIRD_SIZE / 2}px`;
  flyer.innerHTML = `<div><div>${birdSvg(level.id, BIRD_SIZE)}</div></div>`;
  document.body.append(flyer);
  icon.style.visibility = 'hidden';

  // Across, up, and turning are separate, each with its own even easing. Together they make one smooth curve.
  const rise = flyer.firstElementChild!;
  const body = rise.firstElementChild!;
  const timing = { duration: config.globe.flyHomeMs, fill: 'both' } as const;
  play('home');
  flyer.animate({ transform: ['translateX(0)', `translateX(${dx}px)`] }, { ...timing, easing: 'cubic-bezier(0.55, 0, 0.45, 1)' });
  rise.animate({ transform: ['translateY(0)', `translateY(${dy}px)`] }, { ...timing, easing: 'cubic-bezier(0.35, 0, 0.25, 1)' });
  body.animate({ scale: ['1', String(end.width / BIRD_SIZE)] }, { ...timing, easing: 'ease-in-out' });
  // Birds are drawn facing right, so one heading left turns around, then turns back before it reaches the square.
  const facing = dx < -30 ? -1 : 1;
  const turn = (toward: number, tilt: number, offset: number) =>
    ({ transform: `scaleX(${toward}) rotate(${tilt}deg)`, offset, easing: 'ease-in-out' });
  body.animate([turn(1, 0, 0), turn(facing, -14, 0.2), turn(facing, -14, 0.46), turn(1, -10, 0.68), turn(1, 0, 1)], timing).onfinish = () => {
    // The bird in the square is in exactly the same place, so the swap can't be seen.
    icon.style.visibility = '';
    icon.closest('.slot')!.classList.add('perched');
    buzz('perch');
    flyer.remove();
  };
}

/** Where each bird stands along the bar, and where the bar ends. */
const RACE = { first: 0.07, step: 0.205 };

/**
 * The day's result starts as a bar that fills to the player's score, lighting up each bird it passes. The bird it
 * stops at then steps out and becomes the result. Nothing waits for it, and tapping the box skips to the end.
 */
function raceToBird(box: HTMLElement, total: number, day: Level) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rounds = puzzle.rounds.length;
  const reached = config.levels.findIndex((l) => l.id === day.id);
  // Birds are evenly spaced, so the bar runs straight from each one's lowest score to the next one's.
  const stops = [
    ...config.levels.map((l, i) => ({ score: l.dayMin * rounds, at: RACE.first + i * RACE.step })),
    { score: maxScore * rounds, at: 1 },
  ];
  const between = (x: number, from: 'score' | 'at', to: 'score' | 'at') => {
    const i = Math.min(Math.max(stops.findLastIndex((stop) => stop[from] <= x), 0), stops.length - 2);
    const [low, high] = [stops[i]!, stops[i + 1]!];
    return low[to] + ((high[to] - low[to]) * (x - low[from])) / (high[from] - low[from]);
  };
  const goal = between(total, 'score', 'at');

  const race = document.createElement('div');
  race.className = 'race';
  race.ariaHidden = 'true';
  race.innerHTML = `<strong>0</strong>
    <div class="race-bar"><div class="race-track"><div class="race-fill"></div></div>
      ${config.levels.map((l, i) => `<span class="slot" style="left:${stops[i]!.at * 100}%;--bird:${birdColors[l.id]}">${birdSvg(l.id, 32, true)}</span>`).join('')}
    </div>`;
  box.append(race);
  box.classList.add('racing');
  const count = race.querySelector('strong')!;
  const fill = race.querySelector<HTMLElement>('.race-fill')!;
  const birds = [...race.querySelectorAll<HTMLElement>('.slot')];

  const { delay, base, perBird, hold } = config.race;
  const ms = base + perBird * reached;
  const start = performance.now() + delay;
  let skipped = false;
  race.onclick = () => (skipped = true);
  const tick = (now: number) => {
    if (!race.isConnected) return;
    const t = skipped ? 1 : Math.min(Math.max((now - start) / ms, 0), 1);
    const eased = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
    const at = RACE.first + (goal - RACE.first) * eased;
    fill.style.transform = `translateX(${(at - 1) * 100}%)`;
    count.textContent = String(t === 1 ? total : Math.round(between(at, 'at', 'score')));
    birds.forEach((bird, i) => {
      // The day's bird goes by the rounded average, which can come a point or two before the bar gets there.
      if (now < start || i > reached || (t < 1 && at < stops[i]!.at - 0.001) || bird.classList.contains('passed')) return;
      bird.classList.add('passed');
      if (!skipped) buzz('tick');
      fill.style.backgroundColor = birdColors[config.levels[i]!.id];
    });
    if (t < 1) requestAnimationFrame(tick);
    else setTimeout(stepOut, skipped ? 0 : hold);
  };
  const stepOut = () => {
    if (!race.isConnected) return;
    const icon = box.querySelector<HTMLElement>('.big-bird')!;
    buzz(day.id);
    const from = birds[reached]!.querySelector('svg')!.getBoundingClientRect();
    box.classList.replace('racing', 'raced');
    const to = icon.getBoundingClientRect();
    icon.animate({
      transform: [`translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`, 'none'],
      transformOrigin: ['0 0', '0 0'],
    }, { duration: 600, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' });
    birds[reached]!.querySelector('svg')!.style.visibility = 'hidden';
    race.animate({ opacity: [1, 0] }, { duration: 260, fill: 'forwards' }).onfinish = () => race.remove();
  };
  requestAnimationFrame(tick);
}

/** arriving is true straight after the last round, and false when the page opens on a finished day. */
function finalScreen(arriving = false) {
  const scores = guesses.map((g) => g.score);
  const total = scores.reduce((sum, s) => sum + s, 0);
  const day = dayLevel(scores);
  show(`
    <main class="final">
      <div class="outcome total" style="--bird:${birdColors[day.id]}">
        <div class="big-bird">${birdSvg(day.id, 116, true)}</div>
        <div><h2 tabindex="-1"><span id="total" style="min-width:${String(total).length}ch">${total}</span></h2><p class="score">${day.name}</p></div>
      </div>
      <canvas class="scene open ${left ? 'steady' : ''}" tabindex="0" role="img"
        aria-label="Map showing today's five routes, each in the color of the bird you got. Arrow keys move it, plus and minus zoom."></canvas>
      <table>
        <thead><tr><th scope="col">Cities</th><th scope="col">Your guess</th><th scope="col">Bird</th><th scope="col">Best over 100k</th></tr></thead>
        <tbody>${puzzle.rounds.map((r, i) => {
          const g = guesses[i]!;
          const level = levelFor(g.score);
          const rare = isRareFind(g);
          const best = bestScore(r);
          const note = g.score > best ? 'Beat the best' : g.city?.id === r.best.id ? 'Matched the best' : '';
          return `<tr class="${rare ? 'rare' : note ? 'won' : ''}" data-bird="${level.id}" style="--i:${i};--bird:${birdColors[level.id]}">
            <th scope="row"><button type="button" class="replay">${full(r.a)}<span class="sr"> to </span>${upDown}${full(r.b)}<span class="sr"> (replay)</span></button></th>
            <td>${g.city ? full(g.city) : 'No guess'}<strong>${g.score}</strong>${rare ? rareTag : ''}${note ? `<em>${note}</em>` : ''}</td>
            <td class="got">${birdSvg(level.id, 54)}${level.name}</td>
            <td>${full(r.best)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
      <button type="button" id="share">Share</button>
      ${unlimited ? `<a class="button" href="?day=${(number % config.puzzles.days) + 1}">Play five more</a>` : ''}
      <p class="status" role="status"></p>
    </main>`, `<span>#${number}</span>`);

  const canvas = $<HTMLCanvasElement>('canvas');
  const globe = new Globe(canvas, left);
  globe.showOverview(puzzle.rounds.map((round, i) => ({ round, guess: guesses[i]! })));
  if (arriving) raceToBird($('.total'), total, day);
  else countUp($('#total'), total);
  $('table').onclick = (event) => {
    const row = (event.target as HTMLElement).closest('tbody tr');
    const index = [...app.querySelectorAll('tbody tr')].findIndex((r) => r === row);
    if (index < 0) return;
    canvas.scrollIntoView({ behavior: 'smooth', block: 'center' });
    void globe.play({ round: puzzle.rounds[index]!, guess: guesses[index]! });
  };

  let reset = 0;
  $('#share').onclick = async () => {
    const button = $('#share');
    const birds = scores.map((s) => levelFor(s).symbol).join('');
    const text = `${config.gameName} #${number}\n\n${total} ${dayLevel(scores).symbol}\n\n${birds}`;
    try {
      await navigator.clipboard.writeText(text);
      // The button itself says so, because that is where the player is looking.
      clearTimeout(reset);
      buzz('copied');
      button.textContent = '✓ Copied to clipboard';
      button.classList.remove('copied');
      void button.offsetWidth;
      button.classList.add('copied');
      $('.status').innerHTML = '<span class="sr">Copied to clipboard</span>';
      reset = window.setTimeout(() => {
        button.textContent = 'Share';
        button.classList.remove('copied');
        $('.status').textContent = '';
      }, 2500);
    } catch {
      $('.status').textContent = 'Copying is blocked in this browser.';
    }
  };
  $('h2[tabindex]').focus({ preventScroll: true });
}

// ---------- Start ----------

/**
 * A phone keyboard covers the bottom of the page. The map keeps its size, and the page scrolls until the text box
 * sits just above the keyboard, but never so far that the timer leaves the top. If that is not enough on a short
 * phone, the text box moves up over the bottom edge of the map. Suggestions open upward.
 */
const viewport = window.visualViewport;
/** The most height seen at this width. Safari shrinks innerHeight along with the keyboard, so that can't be used. */
let tallest = { width: 0, height: 0 };
let keyboard = 0;
function fit() {
  if (!viewport || viewport.scale > 1.01) return;
  if (viewport.width !== tallest.width) tallest = { width: viewport.width, height: 0 };
  tallest.height = Math.max(tallest.height, viewport.height);
  const covered = tallest.height - viewport.height;
  const before = keyboard;
  keyboard = covered > 120 ? covered : 0;
  const { style, classList } = document.documentElement;
  classList.toggle('keyboard', keyboard > 0);
  style.setProperty('--keyboard', `${keyboard}px`);
  if (keyboard) {
    makeRoom();
    // Safari may still be settling as the keyboard rises.
    setTimeout(makeRoom, 350);
  } else if (before) {
    style.setProperty('--lift', '0px');
    glideToTop();
  }
}
/** Returns to the top of the page. Everything starts from where it was on screen and slides, rather than jumping. */
function glideToTop() {
  if (scrollY < 1) return;
  const before = app.getBoundingClientRect().top;
  for (const old of app.getAnimations()) old.cancel();
  scrollTo(0, 0);
  const moved = before - app.getBoundingClientRect().top;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  app.animate({ transform: [`translateY(${moved}px)`, 'none'] }, { duration: 550, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
}
function makeRoom() {
  const input = document.querySelector<HTMLInputElement>('main input[role=combobox]');
  if (!viewport || !keyboard || !input || document.activeElement !== input) return;
  const { style } = document.documentElement;
  const top = (el: HTMLElement) => el.getBoundingClientRect().top + scrollY;
  // Measured from the map, because the form itself may already be lifted.
  const bottom = top($('canvas')) + $('canvas').offsetHeight + 8 + input.offsetHeight + 10;
  const needed = Math.max(0, bottom - viewport.height);
  // Room for the bird that walks along the timer.
  const most = Math.max(0, top($('.clock')) - 32);
  const target = Math.min(needed, most);
  style.setProperty('--lift', `${target - needed}px`);
  if (Math.abs(viewport.pageTop - target) > 1) scrollTo(0, scrollY + target - viewport.pageTop);
  gather();
}
viewport?.addEventListener('resize', fit);
fit();

/** Asked once per tab. It keeps casual players out, but anyone who reads the page's code can find it. */
function askForCode(): Promise<void> {
  const KEY = 'crow-unlimited';
  try {
    if (sessionStorage.getItem(KEY)) return Promise.resolve();
  } catch {
    // Blocked storage: ask every time.
  }
  app.innerHTML = `
    <header><h1>${config.gameName}</h1></header>
    <main>
      <form class="code">
        <label for="code">Enter the code to play any day</label>
        <input id="code" name="code" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">
        <button>Enter</button>
        <p role="status"></p>
      </form>
    </main>`;
  const input = $<HTMLInputElement>('#code');
  if (matchMedia('(pointer: fine)').matches) input.focus();
  return new Promise((resolve) => {
    $('form').onsubmit = (event) => {
      event.preventDefault();
      if (input.value.trim().toLowerCase() !== config.unlimitedCode) {
        $('[role=status]').textContent = "That's not the code.";
        input.select();
        return;
      }
      try {
        sessionStorage.setItem(KEY, 'yes');
      } catch {
        // Asked again on the next page.
      }
      input.blur();
      resolve();
    };
  });
}

if (unlimited) await askForCode();
try {
  // The version keeps a browser from reusing a copy saved before the days were renumbered.
  puzzle = await getJson<Puzzle>(`puzzles/${date}.json?v=5`);
  // Scores follow from the city, so rounds saved under older scoring are brought up to date.
  guesses = guesses.map(({ city }, i) => ({ city, ...scoreRound(puzzle.rounds[i]!, city) }));
  if (guesses.length < puzzle.rounds.length) startScreen();
  else finalScreen();
} catch {
  app.innerHTML = "<main><p>Today's puzzle did not load. Check your connection and reload.</p></main>";
}
