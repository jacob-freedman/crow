/** Soft colors for the flat map under the guess box: snowy north, brown mountains, desert, plains and woods. */
type XY = [number, number];
type RGB = [number, number, number];

const PLAIN: RGB = [205, 217, 163];

/** Broad regions, painted in order: center, reach in degrees, color and strength. */
const REGIONS: { at: XY; reach: XY; color: RGB; strength: number }[] = [
  { at: [-100, 39], reach: [6, 9], color: [229, 220, 162], strength: 0.85 }, // Great Plains
  { at: [-85, 36], reach: [10, 7], color: [168, 201, 142], strength: 0.85 }, // Eastern woods
  { at: [-83, 30], reach: [9, 3.5], color: [150, 202, 150], strength: 0.8 }, // Gulf and Florida
  { at: [-122.5, 45], reach: [4.5, 6], color: [140, 184, 138], strength: 0.95 }, // Pacific Northwest
  { at: [-120, 37], reach: [3.5, 3.5], color: [214, 211, 146], strength: 0.8 }, // Central Valley
  { at: [-117, 40], reach: [5, 4], color: [226, 208, 163], strength: 0.85 }, // Great Basin
  { at: [-111, 33.5], reach: [9, 5.5], color: [237, 196, 138], strength: 0.95 }, // Southwest desert
  { at: [-109.5, 36.8], reach: [3.5, 2.2], color: [226, 164, 118], strength: 0.7 }, // Red rock
  { at: [-104, 28], reach: [7, 5], color: [234, 204, 150], strength: 0.8 }, // Chihuahuan desert
];

/** Mountains: a line, how far the color spreads, and its strength. Wide, so they read as country rather than streaks. */
const RANGES: { line: XY[]; reach: number; color: RGB; strength: number }[] = [
  { line: [[-119, 54], [-114, 47.5], [-110.5, 44], [-107.5, 40.5], [-106.5, 37.5], [-106, 34.5]], reach: 4, color: [190, 172, 156], strength: 0.85 },
  { line: [[-121.4, 50], [-121.4, 45], [-121, 41.2], [-119.4, 38.2], [-118, 35.5]], reach: 2, color: [178, 172, 152], strength: 0.6 },
  { line: [[-85, 34.5], [-81, 37.4], [-77.8, 40.6], [-74, 43.2], [-70, 45.4]], reach: 3, color: [146, 178, 132], strength: 0.7 },
];
const FROST: RGB = [232, 238, 236];

const blend = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function distanceToLine(x: number, y: number, line: XY[]): number {
  const squash = Math.cos((y * Math.PI) / 180);
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i - 1]!;
    const [x2, y2] = line[i]!;
    const [dx, dy, px, py] = [(x2 - x1) * squash, y2 - y1, (x - x1) * squash, y - y1];
    const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, Math.hypot(px - t * dx, py - t * dy));
  }
  return nearest;
}

export function groundAt(lon: number, lat: number): RGB {
  let color = PLAIN;
  for (const { at, reach, color: tint, strength } of REGIONS) {
    color = blend(color, tint, strength * Math.exp(-(((lon - at[0]) / reach[0]) ** 2) - ((lat - at[1]) / reach[1]) ** 2));
  }
  for (const { line, reach, color: tint, strength } of RANGES) {
    color = blend(color, tint, strength * Math.exp(-((distanceToLine(lon, lat, line) / reach) ** 2)));
  }
  // Winter comes down gradually from the north, a little farther over the upper Midwest and high Rockies.
  const edge = 50.5 - 2.4 * Math.exp(-(((lon + 95) / 10) ** 2)) - 2 * Math.exp(-(((lon + 111) / 6) ** 2));
  color = blend(color, FROST, 0.8 / (1 + Math.exp(-(lat - edge) * 0.55)));
  return color;
}
