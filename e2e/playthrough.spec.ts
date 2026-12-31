import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { birdColors, birdSvg } from '../src/birds.ts';
import { config } from '../src/config.ts';
import { bestScore, dayLevel, isRareFind, levelFor, scoreRound, tooCloseTo } from '../src/scoring.ts';
import { cityFromRow, type CityRow, type Puzzle, type PuzzleCity } from '../src/types.ts';

const PUZZLE = 'e2e/puzzle.json';
const { rounds } = JSON.parse(readFileSync(PUZZLE, 'utf8')) as Puzzle;

/** Towns small enough and close enough to count as rare finds in round 1. */
const rareTown = (JSON.parse(readFileSync('public/data/cities.json', 'utf8')) as CityRow[])
  .map(cityFromRow)
  .find((city) => isRareFind({ city, score: scoreRound(rounds[0]!, city).score }))!;

const hexToRgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const go = (page: Page) => page.getByRole('button', { name: 'Go' });

const begin = (page: Page) => page.locator('#start').click();

async function guess(page: Page, city: PuzzleCity) {
  await page.getByRole('combobox').fill(`${city.name} ${city.state}`);
  await page.getByRole('option').first().click();
  await go(page).click();
}

/** Today's number, by this computer's clock. */
function today() {
  const now = new Date();
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.parse(config.puzzles.firstDate)) / 86_400_000) + 1;
}

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Today's puzzle is always the same one here, so the tests don't depend on the date.
  await page.route('**/puzzles/*.json*', (route) => route.fulfill({ path: PUZZLE }));
  await page.goto('/');
  await begin(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('plays five rounds, keeps progress, and shows results', async ({ page }, info) => {
  let total = 0;
  let hearts = '';
  let last = 0;
  for (const [i, { best, topTown }] of rounds.entries()) {
    const answer = i === 0 ? rareTown : i % 2 ? best : topTown;
    const { score } = scoreRound(rounds[i]!, answer);
    total += score;
    hearts += levelFor(score).symbol;
    await expect(page.getByText(`Round ${i + 1} of 5`)).toBeVisible();
    await expect(page.locator('.tracker .slot svg')).toHaveCount(i);
    // The last bird earned walks along the timer, starting with a pigeon.
    const drawing = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    expect(drawing(await page.locator('.clock svg').evaluate((el) => el.outerHTML))).toEqual(drawing(birdSvg(levelFor(last).id)));
    last = score;
    await guess(page, answer);
    // A tap skips the flight.
    await page.waitForTimeout(250);
    await page.locator('canvas').click();
    await expect(page.locator('.flying')).toHaveCount(0, { timeout: 1000 });
    await expect(page.locator('.score strong')).toHaveText(String(score));
    // The square waits for the bird, which flies up from the map when the next round starts.
    await expect(page.locator('.tracker .slot svg')).toHaveCount(i === 4 ? 5 : i);
    await expect(page.locator('.tracker .slot').nth(i)).toHaveCSS('border-top-color', hexToRgb(birdColors[levelFor(score).id]));
    await expect(page.locator('.rare-banner')).toHaveCount(i === 0 ? 1 : 0);
    // How many people live there is shown once: in the banner for a rare find, otherwise beside the distances.
    await expect(page.locator('.landed').getByText(answer.population.toLocaleString('en-US'))).toHaveCount(1);
    await expect(page.locator('.facts')).toContainText('off the line');
    if (i === 1) await page.screenshot({ path: info.outputPath('facts.png') });
    if (i === 0) {
      await page.waitForTimeout(500);
      await page.screenshot({ path: info.outputPath('rare.png'), fullPage: true });
    }
    if (i === 1) {
      await page.reload();
      await expect(page.locator('#start')).toHaveText('Continue');
      await begin(page);
    } else await page.locator('#next').click();
  }

  await expect(page.locator('tbody tr')).toHaveCount(5);
  // The result starts as a bar that lights up every bird up to the one earned, and no others.
  const reached = ['pigeon', 'turkey', 'cardinal', 'bluejay', 'eagle'].indexOf(dayLevel([total / 5]).id);
  await expect(page.locator('.racing .race')).toBeVisible();
  await expect(page.locator('.total h2')).toBeHidden();
  await expect(page.locator('.race .passed')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('race-1.png') });
  await expect(page.locator('.race .passed')).toHaveCount(reached);
  await page.screenshot({ path: info.outputPath('race-2.png') });
  await expect(page.locator('.race .passed')).toHaveCount(reached + 1);
  await expect(page.locator('.race strong')).toHaveText(String(total));
  await expect(page.locator('.race')).toHaveCount(0);
  await expect(page.locator('.total h2')).toBeVisible();
  await expect(page.locator('h2').last()).toHaveText(String(total));
  // The last column names the best city and leaves out its score.
  await expect(page.locator('tbody tr').first().locator('td').last()).toHaveText(`${rounds[0]!.best.name}, ${rounds[0]!.best.state}`);
  await expect(page.locator('#app')).not.toContainText(/⬜|🟫|🟥|🟦|🟨/u);
  await expect(page.locator('tr.rare')).toHaveCount(1);
  // The day's result sits in a box as wide as the map, with its contents in the middle.
  const box = (await page.locator('.total').boundingBox())!;
  const map = (await page.locator('canvas').boundingBox())!;
  expect(Math.abs(box.x - map.x)).toBeLessThan(1);
  expect(Math.abs(box.width - map.width)).toBeLessThan(1);
  // The bird tilts while it lands, so give it a moment.
  await expect.poll(() => page.locator('.total').evaluate((el) => {
    const outer = el.getBoundingClientRect();
    return Math.abs(el.firstElementChild!.getBoundingClientRect().left - outer.left - (outer.right - el.lastElementChild!.getBoundingClientRect().right));
  })).toBeLessThan(1.5);
  // Columns are evenly spaced, and nothing spills out of its cell.
  const cells = await page.locator('tbody tr').first().locator('th, td').evaluateAll((all) =>
    all.map((el) => ({ width: el.getBoundingClientRect().width, spill: el.scrollWidth - el.clientWidth })));
  for (const { width, spill } of cells) {
    expect(Math.abs(width - cells[0]!.width)).toBeLessThan(1);
    expect(spill).toBeLessThanOrEqual(0);
  }
  await page.waitForTimeout(1800);
  await page.screenshot({ path: info.outputPath('final.png'), fullPage: true });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => void (document.body.dataset.copied = text);
  });
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.locator('#share');
  await expect(share).toHaveText('✓ Copied to clipboard');
  await expect(share).toHaveCSS('background-color', 'rgb(29, 122, 73)');
  await page.screenshot({ path: info.outputPath('copied.png') });
  await expect(share).toHaveText('Share', { timeout: 4000 });
  // The day's score and square, then one square per round.
  expect(await page.evaluate(() => document.body.dataset.copied)).toBe(
    `Crow #${today()}\n\n${total} ${dayLevel([total / 5]).symbol}\n\n${hearts}`,
  );
  await page.locator('.replay').nth(1).click();
  await page.reload();
  await expect(page.locator('tbody tr')).toHaveCount(5);
  // That's all for today, and asking for another day changes nothing.
  await expect(page.locator('main a')).toHaveCount(0);
  await page.goto(`/?day=${today() + 1}`);
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await expect(page.locator('header')).toContainText(`#${today()}`);
});

test('the testing page needs its code, opens any day, and leaves the real game alone', async ({ page }, info) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/puzzles/')) asked.push(r.url().match(/[\d-]{10}/)![0]); });
  await page.goto('/unlimited/?day=5');
  const code = page.getByLabel('Enter the code');
  await expect(code).toBeVisible();
  await code.fill('crow');
  await code.press('Enter');
  await expect(page.getByRole('status')).toHaveText("That's not the code.");
  await expect(page.locator('#start')).toHaveCount(0);
  expect(asked).toEqual([]);
  await page.screenshot({ path: info.outputPath('code.png') });
  await code.fill('Test ');
  await page.getByRole('button', { name: 'Enter' }).click();
  for (let day = 5; day < 7; day++) {
    await begin(page);
    for (const { best } of rounds) {
      await guess(page, best);
      await page.waitForTimeout(250);
      await page.locator('canvas').click();
      await page.locator('#next').click();
    }
    await expect(page.locator('header')).toContainText(`#${day}`);
    await page.getByRole('link', { name: 'Play five more' }).click();
  }
  await expect(page.locator('#start')).toHaveText('Start');
  expect(asked).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
  await page.goto('/');
  await expect(page.locator('#start')).toHaveText('Start');
});

test('plays the whole flight before showing the score', async ({ page }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await page.waitForTimeout(900);
  await shot('0-guess');
  expect(await page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^Arial/);
  expect(await page.locator('canvas').evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.font)).toMatch(/14px Arial/);
  // The five squares sit in the middle of the page.
  const squares = (await page.locator('.tracker').boundingBox())!;
  expect(Math.abs(squares.x + squares.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(1);
  const map = await page.locator('canvas').elementHandle();
  const before = await map!.boundingBox();
  await guess(page, rounds[0]!.best);
  // The reveal plays on the very same map, which stays where it was.
  expect(await page.locator('canvas').evaluate((el, old) => el === old, map)).toBe(true);
  expect(await map!.boundingBox()).toEqual(before);
  // The square must not give the bird away before it lands.
  await expect(page.locator('.tracker .slot svg')).toHaveCount(0);
  await expect(page.locator('.landed')).toBeHidden();
  await page.waitForTimeout(2000);
  await shot('1-flight');
  await expect(page.locator('.landed')).toBeHidden();
  await expect(page.locator('.flying')).toHaveCount(0);
  await page.waitForTimeout(60);
  await shot('1-landing');
  await expect(page.locator('.score strong')).toHaveText(String(bestScore(rounds[0]!)));
  await expect(page.getByText('was waiting')).toHaveCount(0);
  await page.waitForTimeout(500);
  await shot('2-close');
  // Pulls back to the whole route without being asked.
  await page.waitForTimeout(2600);
  await shot('3-whole');
});

test('refuses the two cities and works by keyboard', async ({ page }) => {
  const input = page.getByRole('combobox');
  await input.fill(`${rounds[0]!.a.name} ${rounds[0]!.a.state}`);
  await page.getByRole('option').first().click({ force: true });
  await expect(page.getByRole('status')).toContainText("can't use");
  await expect(go(page)).toBeDisabled();
  await input.fill('wichita');
  await input.press('Enter');
  await expect(go(page)).toBeEnabled();
  await input.press('Enter');
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  // That press only skips the flight. The next one goes on to round 2.
  await expect(page.getByRole('heading', { name: 'Wichita, KS' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText('Round 1 of 5')).toBeAttached();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Round 2 of 5', { exact: true })).toBeAttached();

  // It works the same after watching the whole flight, and after opening the rules with the mouse.
  await input.fill('denver');
  await input.press('Enter');
  await input.press('Enter');
  await expect(page.locator('#next')).toBeVisible({ timeout: 8000 });
  await page.getByRole('button', { name: 'Rules' }).click();
  await page.getByRole('button', { name: 'Got it' }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Round 3 of 5')).toBeAttached();
});

test('shows the finished map at once with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await begin(page);
  await guess(page, rounds[0]!.best);
  await expect(page.locator('.flying')).toHaveCount(0, { timeout: 500 });
});

test('typing on a phone keeps the map full size, with everything needed above the keyboard', async ({ page, isMobile }, info) => {
  test.skip(!isMobile);
  const input = page.getByRole('combobox');
  // Words like "city" make Safari offer the player's address.
  for (const name of ['placeholder', 'aria-label', 'name']) expect(await input.getAttribute(name)).not.toMatch(/city|address/i);
  const map = page.locator('canvas');
  await page.waitForTimeout(600);
  const { width, height } = (await map.boundingBox())!;
  const keyboard = (tall: number) => page.evaluate((h) => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => h });
    visualViewport!.dispatchEvent(new Event('resize'));
  }, tall);
  await input.tap();
  await keyboard(420);
  await input.fill('spring');
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(600);
  const after = (await map.boundingBox())!;
  expect([after.width, after.height]).toEqual([width, height]);
  const edges = (selector: string) => page.locator(selector).evaluate((el) => [el.getBoundingClientRect().top, el.getBoundingClientRect().bottom] as const);
  // A roomy keyboard, then one about as tall as an iPhone's with its extra bar.
  for (const visible of [420, 385, 330]) {
    await keyboard(visible);
    await page.waitForTimeout(500);
    const [inputTop, inputBottom] = await edges('main input');
    expect(inputBottom).toBeLessThanOrEqual(visible);
    expect((await edges('canvas'))[0]).toBeGreaterThanOrEqual(30);
    expect((await edges('.clock'))[0]).toBeGreaterThanOrEqual(22);
    expect((await edges('.clock'))[1]).toBeLessThanOrEqual((await edges('canvas'))[0] + 8);
    const [listTop, listBottom] = await edges('#options');
    expect(listBottom).toBeLessThanOrEqual(inputTop);
    expect(listTop).toBeGreaterThan((await edges('canvas'))[0] + (visible > 380 ? 150 : 90));
    // Only a very short screen needs the text box to overlap the map.
    if (visible > 380) expect(inputTop).toBeGreaterThanOrEqual((await edges('canvas'))[1]);
  }
  await page.screenshot({ path: info.outputPath('keyboard.png') });

  // Pressing Go slides the page back to the top from exactly where it was, with no jump.
  await page.getByRole('option').first().tap();
  const jump = await page.evaluate(() => {
    const top = () => document.querySelector('canvas')!.getBoundingClientRect().top;
    const [before, scrolled] = [top(), scrollY];
    document.querySelector<HTMLElement>('main form button')!.click();
    return { scrolled, scrollNow: scrollY, moved: Math.abs(top() - before) };
  });
  expect(jump.scrolled).toBeGreaterThan(40);
  expect(jump.scrollNow).toBe(0);
  expect(jump.moved).toBeLessThan(1);
  await keyboard(844);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('shows the rules, with each score level with its bird', async ({ page }, info) => {
  await page.getByRole('button', { name: 'Rules' }).click();
  await expect(page.getByRole('heading', { name: 'Rules' })).toBeVisible();
  const rows = page.locator('dialog li');
  await expect(rows).toHaveCount(5);
  const offsets = await rows.evaluateAll((all) => all.map((row) => {
    const baseline = (node: Node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().bottom;
    };
    const name = row.querySelector('.bird')!.lastChild!;
    return Math.abs(baseline(name) - baseline(row.lastElementChild!.firstChild!));
  }));
  for (const offset of offsets) expect(offset).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath('rules.png') });
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.locator('dialog')).toBeHidden();
});

test('ends the round when time runs out', async ({ page }, info) => {
  await page.clock.install();
  await page.reload();
  // Time spent on the start screen doesn't count.
  await page.clock.fastForward(60_000);
  await begin(page);
  const input = page.getByRole('combobox');
  const width = () => page.locator('.time').evaluate((el) => el.getBoundingClientRect().width);
  await input.fill('spr');
  await expect(page.getByRole('option').first()).toBeVisible();
  const full = await width();
  // No digits: only the bar shows the time.
  await expect(page.locator('.clock')).not.toContainText(/\d/);
  await page.clock.fastForward(13_000);
  await expect.poll(async () => (await width()) / full).toBeLessThan(0.7);

  // Reading the rules stops the clock.
  await page.getByRole('button', { name: 'Rules' }).click();
  await page.clock.fastForward(60_000);
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(input).toBeVisible();

  await page.clock.fastForward(12_500);
  await expect(page.locator('.clock.hurry')).toBeVisible();
  await expect.poll(async () => (await width()) / full).toBeLessThan(0.23);
  await page.waitForTimeout(700);
  await expect(page.locator('.time')).toHaveCSS('background-color', hexToRgb('#b3311f'));
  await page.screenshot({ path: info.outputPath('hurry.png') });
  await page.clock.fastForward(12_000);
  await expect(page.getByRole('heading', { name: "Time's up" })).toBeVisible({ timeout: 8000 });
  await expect(page.locator('.score strong')).toHaveText('0');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: info.outputPath('timeout.png') });
  await page.reload();
  await expect(page.getByText('Round 2 of 5', { exact: true })).toBeVisible();
  await begin(page);

  // A city typed out in full still counts.
  await input.fill('Denver');
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.clock.fastForward(50_000);
  await expect(page.getByRole('heading', { name: 'Denver, CO' })).toBeVisible({ timeout: 8000 });
});

test('saved rounds follow their puzzle to its new day', async ({ page }) => {
  const saved = { city: { ...rounds[0]!.best }, perp: 1, par: 1, score: 3 };
  const open = async (version: number, savedOn: string, now: string) => {
    await page.evaluate(([v, date, guess]) => {
      localStorage.setItem('avio', JSON.stringify({ version: v, days: { [date]: [guess] } }));
    }, [version, savedOn, saved] as const);
    await page.clock.setFixedTime(new Date(`${now}T12:00:00`));
    await page.reload();
    return expect(page.locator('#start'));
  };
  // Puzzle 6 is now puzzle 3, on 2026-12-29. What used to be on that day is gone.
  await (await open(4, '2027-01-02', '2026-12-29')).toHaveText('Continue');
  await expect(page.locator('.tracker .slot').first()).toHaveCSS('border-top-color', hexToRgb(birdColors.eagle));
  await (await open(3, '2027-01-02', '2026-12-29')).toHaveText('Continue');
  await (await open(4, '2026-12-29', '2026-12-29')).toHaveText('Start');
  await (await open(4, '2026-12-31', '2026-12-30')).toHaveText('Start');
  await (await open(4, '2027-01-03', '2026-12-30')).toHaveText('Continue');
  // These pairs were redrawn after version 3.
  await (await open(3, '2027-01-03', '2026-12-30')).toHaveText('Start');
  await (await open(5, '2026-12-29', '2026-12-29')).toHaveText('Continue');
});

test('the bird flies from the map to its square without holding up the next round', async ({ page }) => {
  await guess(page, rounds[0]!.best);
  await page.waitForTimeout(250);
  await page.locator('canvas').click();
  await expect(page.locator('.flying')).toHaveCount(0);
  await page.waitForTimeout(500);
  const map = (await page.locator('canvas').boundingBox())!;
  // Read in the page, right after the press, before any time can pass.
  const start = await page.evaluate(() => {
    document.querySelector<HTMLElement>('#next')!.click();
    const box = document.querySelector('.flyer')!.getBoundingClientRect();
    return {
      x: box.left + box.width / 2, y: box.top + box.height / 2,
      round: document.querySelector('.tracker .sr')!.textContent,
      ready: !document.querySelector<HTMLInputElement>('main input')!.disabled,
      hidden: getComputedStyle(document.querySelector('.tracker .slot svg')!).visibility,
    };
  });
  expect(start).toMatchObject({ round: 'Round 2 of 5', ready: true, hidden: 'hidden' });
  expect(start.x).toBeGreaterThan(map.x);
  expect(start.x).toBeLessThan(map.x + map.width);
  expect(start.y).toBeGreaterThan(map.y - 25);
  expect(start.y).toBeLessThan(map.y + map.height);
  // Typing works while it is still in the air.
  await page.getByRole('combobox').fill('spring');
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.locator('.flyer')).toHaveCount(0, { timeout: 2000 });
  await expect(page.locator('.tracker .slot svg')).toBeVisible();
  await expect(page.locator('.tracker .slot.perched')).toHaveCount(1);
});

test('the bird flies in one smooth curve and stops exactly on its square', async ({ page }) => {
  await guess(page, rounds[0]!.best);
  await page.waitForTimeout(250);
  await page.locator('canvas').click();
  await expect(page.locator('.flying')).toHaveCount(0);
  // Step through the flight by hand, so a busy computer can't affect the result.
  const { path, eyes } = await page.evaluate(() => {
    document.querySelector<HTMLElement>('#next')!.click();
    const flight = document.getAnimations().filter((a) =>
      (a.effect as KeyframeEffect).target!.closest('.flyer') && a.effect!.getComputedTiming().iterations === 1);
    const middle = (el: Element) => {
      const box = el.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2] as const;
    };
    for (const a of flight) a.pause();
    const path = Array.from({ length: 41 }, (_, i) => {
      for (const a of flight) a.currentTime = (i / 40) * (a.effect!.getComputedTiming().duration as number) * 0.9999;
      return middle(document.querySelector('.flyer div div')!);
    });
    // The two pictures are framed differently, so compare the bird itself, by its eye.
    return { path, eyes: ['.flyer circle', '.tracker .slot circle'].map((eye) => middle(document.querySelector(eye)!)) };
  });
  const steps = path.slice(1).map((p, i) => [p[0] - path[i]![0], p[1] - path[i]![1]] as const);
  const length = steps.reduce((sum, s) => sum + Math.hypot(...s), 0);
  for (const [i, step] of steps.entries()) {
    expect(step[1], 'never drops back down').toBeLessThanOrEqual(0.01);
    if (i) expect(Math.hypot(step[0] - steps[i - 1]![0], step[1] - steps[i - 1]![1]), `jerk at step ${i}`).toBeLessThan(length * 0.015);
  }
  const [landed, perched] = [eyes[0]!, eyes[1]!];
  expect(Math.hypot(landed[0] - perched[0], landed[1] - perched[1])).toBeLessThan(0.5);
});

test('waits for the start button before showing the cities or starting the clock', async ({ page, isMobile }, info) => {
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const start = page.getByRole('button', { name: 'Start' });
  // Enter starts the game on a computer. A phone has no use for the focus ring.
  if (!isMobile) await expect(start).toBeFocused();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('start.png') });
  // The birds, lowest first, with ranges that meet and end at the highest possible score. The rules say the same.
  const ranges = ['0 – 19', '20 – 49', '50 – 79', '80 – 119', '120 – 200'];
  await expect(page.locator('.ranking small')).toHaveText(ranges);
  const title = await page.getByRole('heading', { name: 'Scoring' }).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = range.getBoundingClientRect();
    return { middle: box.left + box.width / 2, bottom: box.bottom };
  });
  const birds = (await page.locator('.ranking').boundingBox())!;
  expect(Math.abs(title.middle - page.viewportSize()!.width / 2)).toBeLessThan(1);
  expect(title.bottom).toBeLessThanOrEqual(birds.y);
  await expect(page.locator('dialog li > :last-child')).toHaveText(ranges);
  expect((await page.locator('.ranking').boundingBox())!.width).toBeLessThanOrEqual((await page.locator('canvas').boundingBox())!.width);
  const { a, b } = rounds[0]!;
  await expect(page.locator('#app')).not.toContainText(a.name);
  await expect(page.locator('#app')).not.toContainText(b.name);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.locator('.time')).toHaveCount(0);
  await expect(page.locator('main > :first-child')).toHaveText(`Day #${today()}`);
  // The map carries on from where it was, then slides to its place.
  const moved = await page.evaluate(() => {
    const top = () => document.querySelector('canvas')!.getBoundingClientRect().top;
    const before = top();
    document.querySelector<HTMLElement>('#start')!.click();
    return top() - before;
  });
  expect(Math.abs(moved)).toBeLessThan(1);
  await expect(page.locator('.intro')).toContainText(a.name);
  await expect(page.getByRole('combobox')).toBeVisible();
});

test('selecting the text box zooms in on both cities, clear of the suggestions', async ({ page, isMobile }, info) => {
  /** Where each crow's color is on the map, as fractions of its size. */
  const cities = () => page.locator('canvas').evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
    return [[232, 134, 46], [56, 163, 199]].map((color) => {
      let [x, y, count] = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        if (color.some((c, k) => Math.abs(c - data[i + k]!) > 1) || data[i + 3] !== 255) continue;
        x += (i / 4) % el.width;
        y += Math.floor(i / 4 / el.width);
        count++;
      }
      return { x: x / count / el.width, y: y / count / el.height };
    });
  });
  const apart = ([a, b]: { x: number; y: number }[]) => Math.hypot(a!.x - b!.x, a!.y - b!.y);
  await page.waitForTimeout(3200);
  const before = await cities();
  const input = page.getByRole('combobox');
  await (isMobile ? input.tap() : input.click());
  await page.waitForTimeout(1200);
  const after = await cities();
  await page.screenshot({ path: info.outputPath('gathered.png') });
  expect(apart(after)).toBeGreaterThan(apart(before) * 1.5);
  const height = (await page.locator('canvas').boundingBox())!.height;
  // In the middle, allowing for the crows standing above the cities.
  const middle = async (visible: number) => {
    const [a, b] = await cities();
    expect(Math.abs((a!.x + b!.x) / 2 - 0.5)).toBeLessThan(0.05);
    expect(Math.abs(((a!.y + b!.y) / 2) * height - visible / 2)).toBeLessThan(18);
  };
  await middle(height);
  if (!isMobile) return;
  // With a phone keyboard open, suggestions cover the lower part, so the cities move up into what is left.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 460 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await input.fill('spr');
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath('suggesting.png') });
  await middle(height - 100);
  await input.fill('');
  await page.waitForTimeout(700);
  await middle(height);
});

test('the map can be dragged and zoomed while typing, and a guess still plays from there', async ({ page }) => {
  const input = page.getByRole('combobox');
  await page.waitForTimeout(2300);
  await input.click();
  await input.pressSequentially('spr');
  await page.waitForTimeout(1000);
  const colors = () => page.locator('canvas').evaluate((el: HTMLCanvasElement) => {
    const at = (x: number, y: number) => [...el.getContext('2d')!.getImageData(el.width * x, el.height * y, 1, 1).data.slice(0, 3)];
    return [at(0.3, 0.4), at(0.72, 0.75), at(0.5, 0.85)].flat();
  });
  const changed = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0);
  const first = await colors();
  const box = (await page.locator('canvas').boundingBox())!;
  const middle = [box.x + box.width / 2, box.y + box.height * 0.4] as const;
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(middle[0] - 90, middle[1] - 40, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const dragged = await colors();
  expect(changed(first, dragged)).toBeGreaterThan(40);
  // A trackpad pinch.
  await page.locator('canvas').dispatchEvent('wheel', { deltaY: -90, ctrlKey: true });
  await page.waitForTimeout(200);
  expect(changed(dragged, await colors())).toBeGreaterThan(20);
  await expect(input).toBeFocused();
  await input.pressSequentially('ingfield mo');
  await page.getByRole('option').first().click();
  await go(page).click();
  await expect(page.locator('.score strong')).toBeVisible({ timeout: 9000 });
  await expect(page.locator('h2').last()).toHaveText('Springfield, MO');
});

test('only wings make a sound, and the sound button silences them and is remembered', async ({ page }) => {
  // Count the notes and breaths the game starts.
  await page.addInitScript(() => {
    const seen = window as unknown as { notes: number };
    seen.notes = 0;
    // Each kind may have its own start or share its parent's, so hook only where one is actually defined.
    for (const type of [AudioScheduledSourceNode, OscillatorNode, AudioBufferSourceNode]) {
      if (!Object.hasOwn(type.prototype, 'start')) continue;
      const start = type.prototype.start as (...args: number[]) => void;
      type.prototype.start = function (...args: number[]) {
        seen.notes++;
        return start.apply(this, args);
      };
    }
  });
  const notes = () => page.evaluate(() => (window as unknown as { notes: number }).notes);
  await page.reload();
  expect(await notes()).toBe(0);
  await begin(page);
  // Wings as the crows fly in, then nothing more as they touch down.
  await expect.poll(notes, { timeout: 3000 }).toBeGreaterThan(3);
  const arrived = await notes();
  await page.waitForTimeout(2200);
  expect(await notes()).toBe(arrived);
  // Wings again on the way to the middle, then silence along the path and as the bird lands.
  await guess(page, rounds[0]!.best);
  await expect.poll(notes, { timeout: 3000 }).toBeGreaterThan(arrived);
  const flew = await notes();
  await expect(page.locator('.flying')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(300);
  const flown = await notes();
  expect(flown).toBe(flew);
  await page.locator('#next').click();
  await expect.poll(notes).toBeGreaterThan(flown);
  const button = page.getByRole('button', { name: 'Sound' });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(700);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  const quiet = await notes();
  await guess(page, rounds[1]!.best);
  await page.waitForTimeout(2200);
  expect(await notes()).toBe(quiet);
  await page.reload();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
});

test('the header fits on narrow phones, with the squares still centered', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  for (const width of [360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 760 });
    const squares = (await page.locator('.tracker').boundingBox())!;
    const tools = (await page.locator('.tools').boundingBox())!;
    const title = (await page.locator('header h1').boundingBox())!;
    expect(Math.abs(squares.x + squares.width / 2 - width / 2), `centered at ${width}`).toBeLessThan(1);
    expect(tools.x, `no overlap at ${width}`).toBeGreaterThanOrEqual(squares.x + squares.width + 3);
    expect(tools.x + tools.width).toBeLessThanOrEqual(width - 15);
    expect(title.x).toBeGreaterThanOrEqual(15);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('buzzes a phone for everything else', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.addInitScript(() => {
    const seen = window as unknown as { buzzes: string[] };
    seen.buzzes = [];
    navigator.vibrate = (pattern) => (seen.buzzes.push([pattern].flat().join()), true);
  });
  const buzzes = () => page.evaluate(() => (window as unknown as { buzzes: string[] }).buzzes);
  await page.reload();
  await begin(page);
  // Start, then each crow.
  await expect.poll(buzzes, { timeout: 4000 }).toEqual(['12', '8', '8']);
  await guess(page, rounds[0]!.best);
  await expect(page.locator('.flying')).toHaveCount(0, { timeout: 8000 });
  // The suggestion, Go, the flag, the path, and an eagle.
  expect((await buzzes()).slice(3)).toEqual(['6', '12', '18', '6,214,6,214,6,214,6,214,6,214,6', '14,40,16,40,20,40,45']);
});

test('taps on older iPhones neither skip the reveal nor close the keyboard', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  // Behave like Safari: no vibration, but a switch control.
  await page.addInitScript(() => {
    delete (Navigator.prototype as { vibrate?: unknown }).vibrate;
    Object.defineProperty(HTMLInputElement.prototype, 'switch', { value: false, configurable: true });
    const seen = window as unknown as { flips: number };
    seen.flips = 0;
    addEventListener('click', (e) => { if ((e.target as Element).matches('head label')) seen.flips++; }, true);
  });
  const flips = () => page.evaluate(() => (window as unknown as { flips: number }).flips);
  await page.reload();
  await begin(page);
  await page.waitForTimeout(2500);
  const input = page.getByRole('combobox');
  await input.tap();
  await input.fill('springfield mo');
  await page.getByRole('option').first().tap();
  await expect(input).toBeFocused();
  expect(await flips(), 'none while there is a text box').toBe(0);
  await go(page).tap();
  await page.waitForTimeout(3000);
  expect(await flips(), 'the flag').toBeGreaterThan(0);
  await expect(page.locator('.flying')).toHaveCount(1);
  await expect(page.locator('.flying')).toHaveCount(0, { timeout: 5000 });
});

test('nothing stops the phone from handling a tap on the text box itself', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await page.evaluate(() => {
    const seen = window as unknown as { stopped: string[] };
    seen.stopped = [];
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
      addEventListener(type, (e) => { if (e.defaultPrevented) seen.stopped.push(type); });
    }
  });
  const input = page.getByRole('combobox');
  await input.tap();
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS('opacity', '1');
  expect(await page.evaluate(() => (window as unknown as { stopped: string[] }).stopped)).toEqual([]);
});

for (const [name, ring] of [['bluejay', birdColors.bluejay], ['eagle', '#e3b02c']] as const) {
  test(`a rare find that earns a ${name} is in that bird's colors`, async ({ page }, info) => {
    const town = (JSON.parse(readFileSync('public/data/cities.json', 'utf8')) as CityRow[]).map(cityFromRow).find((city) => {
      const { score } = scoreRound(rounds[0]!, city);
      return isRareFind({ city, score }) && levelFor(score).id === name;
    })!;
    await guess(page, town);
    await page.waitForTimeout(250);
    await page.locator('canvas').click();
    const banner = page.locator('.rare-banner');
    await expect(banner).toBeVisible();
    expect(await banner.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(hexToRgb(ring));
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`rare-${name}.png`) });
  });
}

test('birds are centered in their squares', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('#start')).toBeVisible();
  await page.waitForTimeout(800);
  const off = await page.locator('.ranking .slot').evaluateAll((slots) => Promise.all(slots.map(async (slot) => {
    const svg = slot.querySelector('svg')!;
    const [a, b] = [slot.getBoundingClientRect(), svg.getBoundingClientRect()];
    const image = new Image();
    const big = svg.cloneNode(true) as SVGElement;
    big.setAttribute('width', '560');
    big.setAttribute('height', '560');
    image.src = `data:image/svg+xml,${encodeURIComponent(big.outerHTML)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 560;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, 560, 560);
    let [left, right, top, bottom] = [560, 0, 560, 0];
    for (let i = 0; i < 560 * 560; i++) {
      if (data[i * 4 + 3]! < 128) continue;
      left = Math.min(left, i % 560);
      right = Math.max(right, i % 560);
      top = Math.min(top, Math.floor(i / 560));
      bottom = Math.max(bottom, Math.floor(i / 560));
    }
    const scale = b.width / 560;
    return Math.max(
      Math.abs(b.left + ((left + right) / 2) * scale - (a.left + a.width / 2)),
      Math.abs(b.top + ((top + bottom) / 2) * scale - (a.top + a.height / 2)),
    );
  })));
  expect(off).toHaveLength(5);
  for (const pixels of off) expect(pixels).toBeLessThan(0.75);
});

test('the final bird and its score are centered on each other', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await begin(page);
  for (const { best } of rounds) {
    await guess(page, best);
    await page.locator('#next').click();
  }
  await page.waitForTimeout(1500);
  const box = page.locator('.total');
  await expect(box).toContainText('Eagle');
  const shot = (await box.screenshot()).toString('base64');
  const { bird, text, width } = await box.evaluate(async (el, png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    const outer = el.getBoundingClientRect();
    const split = Math.round(el.lastElementChild!.getBoundingClientRect().left - outer.left - 6);
    /** The edges of what is painted between two columns, inside the border. */
    const painted = (from: number, to: number) => {
      let [left, right, top, bottom] = [Infinity, 0, Infinity, 0];
      for (let y = 6; y < image.height - 6; y++) for (let x = from; x < to; x++) {
        const i = (y * image.width + x) * 4;
        if (data[i]! + data[i + 1]! + data[i + 2]! > 600) continue;
        [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
      }
      return { left, right, top, bottom };
    };
    return { bird: painted(8, split), text: painted(split, image.width - 8), width: image.width };
  }, shot);
  expect(Math.abs((bird.top + bird.bottom) / 2 - (text.top + text.bottom) / 2)).toBeLessThan(3);
  expect(text.left - bird.right).toBeGreaterThan(25);
  expect(Math.abs(bird.left - (width - text.right))).toBeLessThan(14);
});

test('says why a guess beside one of the two cities scores so little', async ({ page }, info) => {
  const { a } = rounds[0]!;
  const suburb = (JSON.parse(readFileSync('public/data/cities.json', 'utf8')) as CityRow[]).map(cityFromRow)
    .find((city) => city.id !== a.id && tooCloseTo(rounds[0]!, city) === a)!;
  await guess(page, suburb);
  await page.waitForTimeout(250);
  await page.locator('canvas').click();
  await expect(page.locator('.score strong')).toHaveText(String(scoreRound(rounds[0]!, suburb).score));
  await expect(page.locator('.penalty')).toHaveText(`Within 40 miles of ${a.name}, ${a.state}, so you lose 75% of your points.`);
  await page.waitForTimeout(700);
  await page.screenshot({ path: info.outputPath('penalty.png') });
  await page.getByRole('button', { name: 'Rules' }).click();
  await page.screenshot({ path: info.outputPath('rules.png') });
});

test('a finger scrolls the suggestions and never the page', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const input = page.getByRole('combobox');
  await input.tap();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 420 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  await input.fill('spr');
  const list = page.locator('#options');
  await expect(list.locator('li').nth(5)).toBeAttached();
  await page.waitForTimeout(500);
  const at = () => list.evaluate((el) => ({ list: el.scrollTop, end: el.scrollHeight - el.clientHeight, page: scrollY }));
  const finger = await page.context().newCDPSession(page);
  const box = (await list.boundingBox())!;
  const [x, y] = [box.x + 80, box.y + box.height / 2];
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', by = 0) =>
    finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + by }] });
  /** Holds still before letting go, so there is no glide. */
  const drag = async (by: number) => {
    await touch('touchStart');
    for (let i = 1; i <= 10; i++) await touch('touchMove', (by * i) / 10);
    await page.waitForTimeout(120);
    await touch('touchEnd');
  };
  const before = await at();
  await drag(-100);
  const scrolled = await at();
  // The first few pixels only show that this isn't a tap.
  expect(scrolled.list).toBeGreaterThan(60);
  expect(scrolled.list).toBeLessThanOrEqual(100);
  await expect(input).not.toHaveValue(/,/);
  // At either end nothing else takes over.
  await drag(200);
  await drag(200);
  expect((await at()).list).toBe(0);
  for (let i = 0; i < 2; i++) {
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await drag(-200);
  }
  const end = await at();
  expect(end.end - end.list).toBeLessThan(2);
  expect(end.page).toBe(before.page);
  // A tap still chooses.
  await list.locator('li').last().tap();
  await expect(input).toHaveValue(/,/);
});

test('counts each day once when started and once when finished, and never the testing page', async ({ page, baseURL }) => {
  test.skip(!config.counter.site, 'No counter is set up');
  const counted: string[] = [];
  // Nothing leaves this computer: the counter is a stand-in, and the real address shows the local copy.
  await page.route('https://*.goatcounter.com/**', (route) => {
    const { hostname, searchParams } = new URL(route.request().url());
    expect(hostname).toBe(`${config.counter.site}.goatcounter.com`);
    expect(searchParams.get('ns')).toBe('true');
    counted.push(searchParams.get('p')!);
    return route.fulfill({ status: 200, body: '' });
  });
  const live = `https://${config.counter.host}`;
  await page.route(`${live}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname.startsWith('/puzzles/')) return route.fulfill({ path: PUZZLE });
    return route.fulfill({ response: await page.request.get(`${baseURL}${pathname}${search}`) });
  });
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    sessionStorage.setItem('crow-unlimited', 'yes');
  });
  const playAll = async () => {
    for (const { best } of rounds) {
      await guess(page, best);
      await page.waitForTimeout(250);
      await page.locator('canvas').click();
      await page.locator('#next').click();
    }
  };
  await page.goto(`${live}/unlimited/`);
  await begin(page);
  await playAll();
  expect(counted).toEqual([]);
  await page.goto(`${live}/`);
  await page.waitForTimeout(300);
  expect(counted, 'opening the page is not a play').toEqual([]);
  await begin(page);
  await expect.poll(() => counted).toEqual(['new player', 'started']);
  await page.reload();
  await begin(page);
  await playAll();
  await expect.poll(() => counted).toEqual(['new player', 'started', 'finished']);
  await page.reload();
  await expect(page.locator('tbody tr')).toHaveCount(5);
  expect(counted).toEqual(['new player', 'started', 'finished']);
  // The next day is a new play by the same player.
  await page.clock.setFixedTime(new Date(Date.now() + 86_400_000));
  await page.reload();
  await begin(page);
  await expect.poll(() => counted.slice(3)).toEqual(['started']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
