import { describe, expect, it } from 'vitest';
import { mixCamera, type Camera } from '../src/camera.ts';

const country: Camera = { lon: -96.5, lat: 38.2, tilt: 34, radius: 415 };
const steps = Array.from({ length: 51 }, (_, i) => i / 50);

describe('camera moves', () => {
  it.each([
    ['in to a short route', country, { lon: -92.1, lat: 34.7, tilt: 34, radius: 3975 }],
    ['back out', { lon: -92.1, lat: 34.7, tilt: 34, radius: 3975 }, country],
    ['a slide without zoom', country, { ...country, lon: -80, lat: 30 }],
  ])('goes straight there: %s', (_, from, to) => {
    const path = steps.map((t) => mixCamera(from, to, t));
    expect(path[0]).toEqual(from);
    for (const key of ['lon', 'lat', 'radius'] as const) {
      expect(path.at(-1)![key]).toBeCloseTo(to[key], 6);
      const direction = Math.sign(to[key] - from[key]);
      path.slice(1).forEach((camera, i) => expect((camera[key] - path[i]![key]) * direction).toBeGreaterThanOrEqual(-1e-9));
    }
    // The target crosses the screen in a straight line: its two offsets keep the same proportion.
    for (const { lon, lat, radius } of path.slice(0, -1)) {
      const [x, y] = [(to.lon - lon) * radius, (to.lat - lat) * radius];
      expect(x * (to.lat - from.lat)).toBeCloseTo(y * (to.lon - from.lon), 3);
    }
  });
});
