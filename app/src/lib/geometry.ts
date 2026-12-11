type LatLng = { latitude: number; longitude: number };

/** Each direction of a track is drawn this many metres right of its centre line. */
export const TRACK_SIDE_M = 4.5;

const KY = 110_540;
const kx = (lat: number) => Math.cos((lat * Math.PI) / 180) * 111_320;

/**
 * The line moved `metres` to the right of its travel direction, so the two
 * directions of a track sit side by side like real double track.
 */
export function offsetLine(coords: LatLng[], metres: number): LatLng[] {
  if (coords.length < 2 || metres === 0) return coords;
  const KX = kx(coords[0].latitude);
  return coords.map((c, i) => {
    const a = coords[Math.max(0, i - 1)];
    const b = coords[Math.min(coords.length - 1, i + 1)];
    const dx = (b.longitude - a.longitude) * KX;
    const dy = (b.latitude - a.latitude) * KY;
    const n = Math.hypot(dx, dy) || 1;
    // Right of heading (dx, dy) is (dy, -dx).
    return { latitude: c.latitude + ((-dx / n) * metres) / KY, longitude: c.longitude + ((dy / n) * metres) / KX };
  });
}

/** A point moved `metres` to the right of heading `bearing` (degrees from north). */
export function offsetPoint(p: LatLng, bearing: number, metres: number): LatLng {
  const r = (bearing * Math.PI) / 180;
  return {
    latitude: p.latitude + (-Math.sin(r) * metres) / KY,
    longitude: p.longitude + (Math.cos(r) * metres) / kx(p.latitude),
  };
}

/** Metres between two points (fine for a few km). */
export function distanceM(a: LatLng, b: LatLng): number {
  return Math.hypot((b.longitude - a.longitude) * kx(a.latitude), (b.latitude - a.latitude) * KY);
}

/** The point `d` metres along a route, and the heading there. */
export function alongRoute(route: LatLng[], cum: number[], d: number): { p: LatLng; bearing: number } {
  let i = 1;
  while (i < route.length - 1 && cum[i] < d) i++;
  const [a, b] = [route[i - 1], route[i]];
  const f = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
  const bearing =
    (Math.atan2((b.longitude - a.longitude) * kx(a.latitude), (b.latitude - a.latitude) * KY) * 180) / Math.PI;
  return {
    p: { latitude: a.latitude + (b.latitude - a.latitude) * f, longitude: a.longitude + (b.longitude - a.longitude) * f },
    bearing,
  };
}
