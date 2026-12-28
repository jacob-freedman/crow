/** Where the map is looked at from, and how the view moves between two such places. */
export interface Camera {
  /** The place shown at the center of the view. */
  lon: number;
  lat: number;
  /** How far south of that place the camera sits, in degrees. */
  tilt: number;
  /** Radius of the globe in CSS pixels. */
  radius: number;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const nearestLon = (from: number, to: number) => from + ((((to - from) % 360) + 540) % 360) - 180;

/**
 * The view partway from a to b. It zooms about the one spot that sits at the same place on screen in both, so
 * everything else travels straight toward or away from it, with no swinging past the target and back.
 */
export function mixCamera(a: Camera, b: Camera, t: number): Camera {
  const radius = a.radius * (b.radius / a.radius) ** t;
  const whole = 1 - a.radius / b.radius;
  // With no zoom there is no such spot, only a plain slide.
  const pan = Math.abs(whole) < 1e-3 ? t : (1 - a.radius / radius) / whole;
  return { lon: mix(a.lon, nearestLon(a.lon, b.lon), pan), lat: mix(a.lat, b.lat, pan), tilt: mix(a.tilt, b.tilt, t), radius };
}
