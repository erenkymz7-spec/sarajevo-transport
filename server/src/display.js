// What the map draws: a clean line network, the direction of each pattern,
// and the stops ahead of a vehicle with arrival times.

import { haversine } from './geo.js';
import { localClock, offsetAtAlong } from './arrivals.js';

// Most tram and trolleybus lines run to or from the old town, so "towards
// Baščaršija" is what riders mean by inbound.
export const CENTER = { lat: 43.8597, lon: 18.4313 };

/** 'inbound' (ends nearer Baščaršija), 'outbound', or null for loops. */
export function patternDirection(p) {
  const [a, b] = [p.polyline.points[0], p.polyline.points.at(-1)];
  const dStart = haversine(a[0], a[1], CENTER.lat, CENTER.lon);
  const dEnd = haversine(b[0], b[1], CENTER.lat, CENTER.lon);
  if (Math.abs(dStart - dEnd) < 300) return null;
  return dEnd < dStart ? 'inbound' : 'outbound';
}

/** Points every `step` metres along [[lat, lon], ...]. */
export function densify(points, step = 10) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [la0, lo0] = points[i - 1], [la1, lo1] = points[i];
    const n = Math.max(1, Math.ceil(haversine(la0, lo0, la1, lo1) / step));
    for (let k = 1; k <= n; k++) out.push([la0 + ((la1 - la0) * k) / n, lo0 + ((lo1 - lo0) * k) / n]);
  }
  return out;
}

/** Chaikin corner cutting: rounds the corners of a polyline, keeps its ends. */
export function smooth(points, iterations = 2) {
  let pts = points;
  for (let it = 0; it < iterations && pts.length > 2; it++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    out.push(pts.at(-1));
    pts = out;
  }
  return pts;
}

/** Drop points closer than minGapM to the previous kept one; rounds to ~1 m. */
export function thin(points, minGapM = 6) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = out.at(-1);
    if (haversine(last[0], last[1], points[i][0], points[i][1]) >= minGapM || i === points.length - 1) out.push(points[i]);
  }
  return out.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
}

/** Moving average over ±k points: irons out the few-metre zigzags of GTFS shapes. Keeps the ends. */
export function average(points, k = 4) {
  return points.map((_, i) => {
    const r = Math.min(k, i, points.length - 1 - i);
    let la = 0, lo = 0;
    for (let j = i - r; j <= i + r; j++) { la += points[j][0]; lo += points[j][1]; }
    return [la / (2 * r + 1), lo / (2 * r + 1)];
  });
}

/** Douglas-Peucker: drops points within tolM of the line through their neighbours. */
export function simplify(points, tolM = 0.8) {
  if (points.length < 3) return points.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]);
  const kx = Math.cos((points[0][0] * Math.PI) / 180) * 111_320, ky = 110_540;
  const xy = points.map(([la, lo]) => [lo * kx, la * ky]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    let worst = -1, worstD = tolM;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / len2));
      const d = Math.hypot(xy[i][0] - ax - t * dx, xy[i][1] - ay - t * dy);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return points.filter((_, i) => keep[i]).map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]);
}

/** A shape as the map draws it: evened out, corners rounded, few points. */
export const displayLine = (points) => simplify(average(densify(points, 5), 5), 0.6);

/**
 * The tram and trolleybus network, each stretch of track drawn once per
 * travel direction.
 *
 * Every pattern is smoothed first, then adds only the track no earlier
 * pattern already covers in the same heading. Busy patterns go first so they
 * set the geometry; a new piece starts and ends exactly on the track drawn
 * before it, so there are no gaps or stray strands when zoomed in.
 *
 * For modes in `byDirection` the two ways along a street are separate lines
 * (coordinates in travel order), so the map can draw them side by side;
 * `direction` is the pattern's inbound/outbound, used for colour. Other modes
 * get one line per street. Lines: [{ id, mode, direction, coordinates }].
 */
export function buildNetwork(model, { modes = ['tram', 'trolleybus'], byDirection = ['tram', 'trolleybus'], coverM = 12, minRunM = 40 } = {}) {
  const lines = [];
  const kx = Math.cos((CENTER.lat * Math.PI) / 180) * 111_320;
  const ky = 110_540;
  const cell = coverM;
  const toCell = ([lat, lon]) => [Math.floor((lon * kx) / cell), Math.floor((lat * ky) / cell)];
  /** Unit heading at each point, from its neighbours. */
  const headings = (pts) =>
    pts.map((_, i) => {
      const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)];
      const dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky;
      const n = Math.hypot(dx, dy) || 1;
      return [dx / n, dy / n];
    });

  for (const mode of modes) {
    const split = byDirection.includes(mode);
    const grid = new Map();
    /** Nearest drawn point within coverM going the same way (any way if not split), or null. */
    const nearest = (p, h) => {
      const [cx, cy] = toCell(p);
      let best = null;
      let bestD = coverM;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (split && h[0] * q.h[0] + h[1] * q.h[1] < 0.5) continue;
            const d = haversine(p[0], p[1], q.p[0], q.p[1]);
            if (d < bestD) { bestD = d; best = q.p; }
          }
        }
      }
      return best;
    };
    const addLine = (coords) => {
      const pts = densify(coords, 4);
      headings(pts).forEach((h, i) => {
        const k = toCell(pts[i]).join(',');
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push({ p: pts[i], h });
      });
    };

    const patterns = [...model.patterns.values()]
      .filter((p) => p.mode === mode)
      .sort((a, b) => (b.tripCount ?? 0) - (a.tripCount ?? 0) || b.polyline.length - a.polyline.length);
    for (const p of patterns) {
      const direction = split ? patternDirection(p) : null;
      const pts = densify(displayLine(p.polyline.points), 4);
      const hs = headings(pts);
      const flags = pts.map((q, i) => nearest(q, hs[i]) !== null);
      let run = [];
      const flush = () => {
        // Short detours of a few metres are shape noise, not new track.
        if ((run.length - 1) * 4 >= minRunM) {
          const coordinates = simplify(run, 0.6);
          lines.push({ id: `${p.id}:${lines.length}`, mode, direction, coordinates });
          addLine(coordinates);
        }
        run = [];
      };
      for (let i = 0; i < pts.length; i++) {
        if (!flags[i]) {
          // Join onto the track drawn before, so there is no gap.
          if (!run.length && i > 0) run.push(nearest(pts[i - 1], hs[i - 1]) ?? pts[i - 1]);
          run.push(pts[i]);
        } else if (run.length) {
          run.push(nearest(pts[i], hs[i]) ?? pts[i]);
          flush();
        }
      }
      flush();
    }
  }
  return lines;
}

/**
 * A pattern's line as the map draws it, with distances along it.
 * Distances along the raw shape are converted with `scale`.
 */
const tracks = new WeakMap();
function trackOf(p) {
  if (!tracks.has(p)) {
    const pts = displayLine(p.polyline.points);
    const kx = Math.cos((pts[0][0] * Math.PI) / 180) * 111_320, ky = 110_540;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot((pts[i][1] - pts[i - 1][1]) * kx, (pts[i][0] - pts[i - 1][0]) * ky));
    }
    tracks.set(p, { pts, cum, kx, ky, scale: cum.at(-1) / (p.polyline.length || 1) });
  }
  return tracks.get(p);
}

function locate(t, d) {
  d = Math.max(0, Math.min(t.cum.at(-1), d));
  let i = 1;
  while (i < t.cum.length - 1 && t.cum[i] < d) i++;
  const [a, b] = [t.pts[i - 1], t.pts[i]];
  const f = (d - t.cum[i - 1]) / (t.cum[i] - t.cum[i - 1] || 1);
  return { i, lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f, a, b };
}

/**
 * A vehicle placed on its line: { lat, lon, bearing, path }.
 * `path` is the way along the line since the previous update (travel order),
 * so the map can move the vehicle along the track instead of cutting corners.
 */
export function vehicleOnTrack(model, v) {
  const p = v.patternId ? model.patterns.get(v.patternId) : null;
  if (!p || v.along == null) return null;
  const t = trackOf(p);
  const here = locate(t, v.along * t.scale);
  const bearing = (Math.atan2((here.b[1] - here.a[1]) * t.kx, (here.b[0] - here.a[0]) * t.ky) * 180) / Math.PI;
  let path = null;
  const moved = v.prevAlong == null ? 0 : v.along - v.prevAlong;
  if (moved > 0 && moved < 1500) {
    const from = locate(t, v.prevAlong * t.scale);
    path = [[from.lat, from.lon], ...t.pts.slice(from.i, here.i), [here.lat, here.lon]];
    path = path.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]);
  }
  return { lat: +here.lat.toFixed(6), lon: +here.lon.toFixed(6), bearing: Math.round((bearing + 360) % 360), path };
}

const AT_STOP_M = 30;

/** "13:42" in Sarajevo time, `seconds` from now. */
export function clockIn(seconds, now = Date.now()) {
  const s = (localClock(now + seconds * 1000).seconds) % 86_400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
}

/**
 * Stops still ahead of a vehicle: [{ id, name, lat, lon, stopsAway, etaSeconds, time }].
 * With user coordinates, `nearestIndex` points at the upcoming stop closest to them (within 1.5 km).
 */
export function upcomingStops(model, v, { lat, lon, now = Date.now() } = {}) {
  const p = v.patternId ? model.patterns.get(v.patternId) : null;
  if (!p || v.along == null) return { stops: [], nearestIndex: null };
  const from = offsetAtAlong(p, v.along);
  const stops = [];
  let ahead = 0;
  for (const s of p.stops) {
    if (s.along < v.along - AT_STOP_M) continue;
    const st = model.stops.get(s.stopId);
    const atStop = s.along - v.along <= AT_STOP_M;
    if (!atStop) ahead++;
    const etaSeconds = atStop ? 0 : Math.max(0, Math.round(s.offset - from));
    stops.push({
      id: s.stopId, name: st?.name ?? '', lat: st?.lat, lon: st?.lon,
      stopsAway: atStop ? 0 : ahead, etaSeconds, time: clockIn(etaSeconds, now),
    });
  }
  let nearestIndex = null;
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    let best = 1500;
    stops.forEach((s, i) => {
      const d = haversine(lat, lon, s.lat, s.lon);
      if (d < best) { best = d; nearestIndex = i; }
    });
  }
  return { stops, nearestIndex };
}
