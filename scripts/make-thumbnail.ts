/** Draws public/thumbnail.jpg, the picture shown when someone texts the link. Needs `npm run dev` running. */
import { chromium } from '@playwright/test';
import { paths } from './paths.ts';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto('http://localhost:5173/');
await page.evaluate(async () => {
  const from = (path: string) => import(/* @vite-ignore */ path);
  const { Globe } = await from('/src/globe.ts');
  const { birdSvg, crowSvg } = await from('/src/birds.ts');
  document.body.innerHTML = `
    <style>
      body { position: relative; width: 1200px; height: 630px; overflow: hidden; background: #f6f1e4; }
      body > * { position: absolute; }
      canvas { left: -60px; top: -50px; width: 1320px; height: 730px; }
      svg { display: block; }
      h1 { left: 0; right: 0; top: 26px; text-align: center; font-size: 150px; line-height: 1; letter-spacing: -3px; color: #22313a;
        -webkit-text-stroke: 20px #f6f1e4; paint-order: stroke fill; }
      .row { left: 0; right: 0; bottom: 26px; display: flex; justify-content: center; gap: 22px; }
      .row span { padding: 10px; border-radius: 26px; background: #fffdf7; border: 5px solid; }
    </style>
    <canvas></canvas>
    <svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" stroke-linecap="round">
      <path d="M215 395 H985" stroke="#22313a" stroke-width="9" stroke-dasharray="1 24"/>
      <ellipse cx="600" cy="396" rx="24" ry="9" fill="#22313a" opacity="0.3"/>
      <path d="M600 394 V222" stroke="#6d7a80" stroke-width="11"/>
      <path d="M606 226 C645 208 672 244 722 226 V296 C672 314 645 278 606 296 Z" fill="#23925a"/>
      <circle cx="215" cy="395" r="17" fill="#e8862e" stroke="#fff" stroke-width="7"/>
      <circle cx="985" cy="395" r="17" fill="#38a3c7" stroke="#fff" stroke-width="7"/>
    </svg>
    <div style="left:105px;top:172px">${crowSvg(0, 220)}</div>
    <div style="left:875px;top:172px;transform:scaleX(-1)">${crowSvg(1, 220)}</div>
    <h1>Crow</h1>
    <div class="row">${[['pigeon', '#8b98a5'], ['turkey', '#7a4526'], ['cardinal', '#d8392b'], ['bluejay', '#2f7fc4'], ['eagle', '#e5a50a']]
      .map(([id, color]) => `<span style="border-color:${color}">${birdSvg(id, 104, true)}</span>`).join('')}</div>`;
  // Only the map: the start screen's small circling crows would clutter the picture.
  const globe = new Globe(document.querySelector('canvas'));
  globe.drawCircling = () => {};
});
await page.waitForTimeout(1500);
await page.screenshot({ path: paths.thumbnail, type: 'jpeg', quality: 88 });
await browser.close();
