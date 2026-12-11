// Journey planner: from one point to another by tram, trolleybus and bus,
// with transfers, from the GTFS timetable (RAPTOR: one round per ride).
//
// Times are timetable times; there is no real-time data, so delays are not
// taken into account.

import { haversine } from './geo.js';
import { serviceActive } from './gtfs.js';
import { localClock } from './arrivals.js';
import { patternDirection } from './display.js';

// Walking: 1.2 m/s, streets ~25% longer than the straight line.
const WALK_SPEED = 1.2;
const DETOUR = 1.25;
/** Walking to the first stop and from the last stop. */
const ACCESS_M = 900;
/** Walking between stops to change vehicles. */
const TRANSFER_M = 350;
/** Time to change vehicles at the same stop. */
const MIN_TRANSFER_S = 60;
/** Most vehicles in one journey (3 transfers). */
const MAX_RIDES = 4;
/** Only trips leaving within this many hours are searched. */
const HORIZON_S = 4 * 3600;
/** Walking alone is offered up to this distance. */
const WALK_ONLY_M = 1500;
/** An option leaving up to this much later but arriving this much later is dropped. */
const SLOW_S = 10 * 60;

export const walkSeconds = (m) => Math.round((m * DETOUR) / WALK_SPEED);

const cache = new WeakMap();

/** Stops, routes (one per pattern, trips sorted by time) and footpaths, built once per model. */
function prepare(model) {
  if (cache.has(model)) return cache.get(model);
  const stopIds = [...model.stopPatterns.keys()].filter((id) => model.stops.has(id));
  const index = new Map(stopIds.map((id, i) => [id, i]));
  const stops = stopIds.map((id) => model.stops.get(id));

  const tripsByPattern = new Map();
  for (const t of model.tripTimes.values()) {
    if (!tripsByPattern.has(t.patternId)) tripsByPattern.set(t.patternId, []);
    tripsByPattern.get(t.patternId).push(t);
  }
  const routes = [];
  for (const [patternId, trips] of tripsByPattern) {
    const pattern = model.patterns.get(patternId);
    const ids = pattern.stops.map((s) => index.get(s.stopId));
    if (ids.some((i) => i === undefined)) continue;
    trips.sort((a, b) => a.times[0] - b.times[0]);
    routes.push({ pattern, stops: ids, trips });
  }
  const stopRoutes = stops.map(() => []);
  routes.forEach((r, ri) => r.stops.forEach((s, i) => stopRoutes[s].push({ ri, i })));

  const foot = stops.map(() => []);
  for (let a = 0; a < stops.length; a++) {
    for (let b = a + 1; b < stops.length; b++) {
      const d = haversine(stops[a].lat, stops[a].lon, stops[b].lat, stops[b].lon);
      if (d > TRANSFER_M) continue;
      const secs = Math.max(MIN_TRANSFER_S, walkSeconds(d));
      foot[a].push({ to: b, secs, dist: Math.round(d) });
      foot[b].push({ to: a, secs, dist: Math.round(d) });
    }
  }
  const prepared = { stops, routes, stopRoutes, foot };
  cache.set(model, prepared);
  return prepared;
}

/** Stops within walking distance of a point (the nearest few if none is close). */
function nearbyStops(g, lat, lon) {
  const all = g.stops
    .map((s, i) => ({ stop: i, dist: haversine(lat, lon, s.lat, s.lon) }))
    .sort((a, b) => a.dist - b.dist);
  let near = all.filter((x) => x.dist <= ACCESS_M);
  if (near.length === 0) near = all.slice(0, 3).filter((x) => x.dist <= 2500);
  return near.map((x) => ({ ...x, dist: Math.round(x.dist), secs: x.dist < 30 ? 0 : walkSeconds(x.dist) }));
}

/** [[lat, lon]] of a pattern's shape between two distances along it. */
function shapeBetween(pattern, from, to) {
  const { points, cum } = pattern.polyline;
  const at = (d) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const span = cum[i] - cum[i - 1];
    const f = span > 0 ? Math.min(1, Math.max(0, (d - cum[i - 1]) / span)) : 0;
    return [points[i - 1][0] + f * (points[i][0] - points[i - 1][0]), points[i - 1][1] + f * (points[i][1] - points[i - 1][1])];
  };
  const out = [at(from)];
  let last = from;
  for (let i = 0; i < cum.length; i++) {
    if (cum[i] <= from || cum[i] >= to) continue;
    if (cum[i] - last < 8) continue;
    out.push(points[i]);
    last = cum[i];
  }
  out.push(at(to));
  return out.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
}

const hhmm = (secs) => {
  const s = ((Math.round(secs) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
};

/**
 * Journeys from one point to another, leaving now or later.
 * @returns {{ journeys: object[] }}  best options, earliest arrival first
 */
export function planJourneys(model, from, to, { now = Date.now(), maxResults = 5 } = {}) {
  const g = prepare(model);
  const t0 = localClock(now).seconds; // seconds since today's local midnight
  const midnight = now - t0 * 1000;

  // Trips that run today (and yesterday's past midnight), per route, by time.
  const activeCache = new Map();
  const running = (serviceId, dayOffset) => {
    const key = `${serviceId}|${dayOffset}`;
    if (!activeCache.has(key)) {
      const day = localClock(now, dayOffset);
      activeCache.set(key, serviceActive(model, serviceId, day.date, day.weekday));
    }
    return activeCache.get(key);
  };
  const trips = g.routes.map((r) => {
    const list = [];
    for (const dayOffset of [-1, 0]) {
      const base = dayOffset * 86_400;
      for (const trip of r.trips) {
        if (trip.times[0] + base > t0 + HORIZON_S) break;
        if (trip.times[trip.times.length - 1] + base < t0) continue;
        if (running(trip.serviceId, dayOffset)) list.push({ trip, base });
      }
    }
    return list.sort((a, b) => a.trip.times[0] + a.base - (b.trip.times[0] + b.base));
  });

  const access = nearbyStops(g, from.lat, from.lon);
  const egress = nearbyStops(g, to.lat, to.lon);

  const found = [];
  let start = t0;
  for (let run = 0; run < 3 && found.length < maxResults * 2; run++) {
    const results = raptor(g, trips, access, egress, start).map((r) => build(g, r, from, to, midnight));
    if (results.length === 0) break;
    found.push(...results);
    // Next run: leave a minute after the earliest option of this one, for later departures.
    start = Math.max(start, Math.min(...results.map((j) => j.leaveSecs))) + 60;
  }

  // Walking only, when it is not far.
  const direct = haversine(from.lat, from.lon, to.lat, to.lon);
  if (direct <= WALK_ONLY_M) {
    const secs = walkSeconds(direct);
    found.push(build(g, { walkOnly: true, secs, dist: Math.round(direct), start: t0 }, from, to, midnight));
  }

  // One of each, without options that another beats on every count.
  const unique = [...new Map(found.map((j) => [j.signature, j])).values()];
  const kept = unique.filter(
    (a) =>
      !unique.some(
        (b) =>
          b !== a &&
          b.leaveSecs >= a.leaveSecs &&
          b.arriveSecs <= a.arriveSecs &&
          b.rides <= a.rides &&
          (b.leaveSecs > a.leaveSecs || b.arriveSecs < a.arriveSecs || b.rides < a.rides),
      ) &&
      // Not worth it either: leaving a few minutes later only to arrive much later.
      !unique.some(
        (b) => b !== a && b.leaveSecs >= a.leaveSecs - SLOW_S && b.arriveSecs <= a.arriveSecs - SLOW_S,
      ),
  );
  kept.sort((a, b) => a.arriveSecs - b.arriveSecs || a.rides - b.rides);
  return {
    journeys: kept.slice(0, maxResults).map(({ signature, leaveSecs, arriveSecs, ...j }) => j),
  };
}

/** RAPTOR rounds: after round k the best arrival using k vehicles. */
function raptor(g, trips, access, egress, start) {
  const n = g.stops.length;
  const best = new Float64Array(n).fill(Infinity);
  let arr = new Float64Array(n).fill(Infinity);
  let label = new Array(n).fill(null);
  let marked = new Set();
  for (const a of access) {
    const t = start + a.secs;
    if (t < arr[a.stop]) {
      arr[a.stop] = t;
      best[a.stop] = t;
      label[a.stop] = { type: 'access', stop: a.stop, secs: a.secs, dist: a.dist };
      marked.add(a.stop);
    }
  }

  const results = [];
  let bestTarget = Infinity;
  for (let k = 1; k <= MAX_RIDES && marked.size > 0; k++) {
    const prevArr = arr;
    const prevLabel = label;
    arr = Float64Array.from(prevArr);
    label = prevLabel.slice();

    // Routes through stops improved in the last round, from the earliest such stop.
    const queue = new Map();
    for (const s of marked) {
      for (const { ri, i } of g.stopRoutes[s]) {
        if (!queue.has(ri) || i < queue.get(ri)) queue.set(ri, i);
      }
    }
    marked = new Set();

    for (const [ri, first] of queue) {
      const route = g.routes[ri];
      const list = trips[ri];
      if (list.length === 0) continue;
      let cur = null;
      let boardI = -1;
      let boardLabel = null;
      for (let i = first; i < route.stops.length; i++) {
        const s = route.stops[i];
        if (cur) {
          const t = cur.trip.times[i] + cur.base;
          if (t < best[s] && t < bestTarget) {
            arr[s] = t;
            best[s] = t;
            label[s] = { type: 'ride', route, trip: cur, boardI, alightI: i, prev: boardLabel };
            marked.add(s);
          }
        }
        // Board here, or an earlier trip, if we were at this stop in time.
        if (i === route.stops.length - 1 || prevArr[s] === Infinity) continue;
        const ready = prevArr[s] + (prevLabel[s]?.type === 'ride' ? MIN_TRANSFER_S : 0);
        if (cur && ready > cur.trip.times[i] + cur.base) continue;
        const next = list.find((x) => x.trip.times[i] + x.base >= ready);
        if (next && next !== cur) {
          cur = next;
          boardI = i;
          boardLabel = prevLabel[s];
        }
      }
    }

    // Walk to nearby stops from where a vehicle was left.
    const left = [...marked].map((s) => [s, arr[s], label[s]]);
    for (const [s, t0, lab] of left) {
      for (const f of g.foot[s]) {
        const t = t0 + f.secs;
        if (t < best[f.to] && t < bestTarget) {
          arr[f.to] = t;
          best[f.to] = t;
          label[f.to] = { type: 'walk', from: s, to: f.to, secs: f.secs, dist: f.dist, prev: lab };
          marked.add(f.to);
        }
      }
    }

    for (const e of egress) {
      const t = arr[e.stop] + e.secs;
      if (t < bestTarget && label[e.stop] && label[e.stop].type !== 'access') {
        bestTarget = t;
        results.push({ k, stop: e.stop, label: label[e.stop], egress: e, arrival: t });
      }
    }
  }
  // A journey with one more transfer must save at least 3 minutes.
  return results.filter((r, i) => i === 0 || r.arrival <= results[i - 1].arrival - 180);
}

function stopInfo(g, i) {
  const s = g.stops[i];
  return { id: s.id, name: s.name, lat: s.lat, lon: s.lon };
}

/** Turn a RAPTOR result into legs with clock times and shapes. */
function build(g, r, from, to, midnight) {
  const point = (p) => ({ name: null, lat: p.lat, lon: p.lon });
  const walk = (a, b, secs, dist, startSecs) => ({
    type: 'walk',
    from: a,
    to: b,
    minutes: Math.max(1, Math.round(secs / 60)),
    distanceM: dist,
    departure: hhmm(startSecs),
    arrival: hhmm(startSecs + secs),
    coordinates: [[a.lat, a.lon], [b.lat, b.lon]],
  });
  const finish = (legs, leaveSecs, arriveSecs, signature) => ({
    departure: hhmm(leaveSecs),
    arrival: hhmm(arriveSecs),
    departTs: midnight + leaveSecs * 1000,
    arriveTs: midnight + arriveSecs * 1000,
    durationMin: Math.round((arriveSecs - leaveSecs) / 60),
    rides: legs.filter((l) => l.type === 'ride').length,
    walkM: legs.filter((l) => l.type === 'walk').reduce((sum, l) => sum + l.distanceM, 0),
    legs,
    signature,
    leaveSecs,
    arriveSecs,
  });

  if (r.walkOnly) {
    return finish([walk(point(from), point(to), r.secs, r.dist, r.start)], r.start, r.start + r.secs, 'walk');
  }

  // Follow the labels back from the last stop.
  const chain = [];
  for (let lab = r.label; lab; lab = lab.prev) {
    chain.unshift(lab);
    if (lab.type === 'access') break;
  }
  const legs = [];
  const ids = [];
  let clock = null;
  let rideEnd = null;
  for (const lab of chain) {
    if (lab.type === 'access') continue;
    if (lab.type === 'ride') {
      const { route, trip, boardI, alightI } = lab;
      const p = route.pattern;
      const dep = trip.trip.times[boardI] + trip.base;
      const arrS = trip.trip.times[alightI] + trip.base;
      ids.push(trip.trip.id);
      legs.push({
        type: 'ride',
        line: p.shortName,
        mode: p.mode,
        routeId: p.routeId,
        patternId: p.id,
        headsign: p.headsign,
        direction: patternDirection(p),
        from: stopInfo(g, route.stops[boardI]),
        to: stopInfo(g, route.stops[alightI]),
        departure: hhmm(dep),
        arrival: hhmm(arrS),
        stops: alightI - boardI,
        minutes: Math.round((arrS - dep) / 60),
        coordinates: shapeBetween(p, p.stops[boardI].along, p.stops[alightI].along),
        depSecs: dep,
      });
      clock = arrS;
      rideEnd = arrS;
    } else if (lab.type === 'walk') {
      legs.push(walk(stopInfo(g, lab.from), stopInfo(g, lab.to), lab.secs, lab.dist, clock));
      clock += lab.secs;
    }
  }
  const first = legs.find((l) => l.type === 'ride');
  const acc = chain[0].type === 'access' ? chain[0] : { secs: 0, dist: 0, stop: null };
  const leaveSecs = first.depSecs - acc.secs;
  if (acc.dist >= 30) legs.unshift(walk(point(from), stopInfo(g, acc.stop), acc.secs, acc.dist, leaveSecs));
  let arrival = r.arrival;
  if (r.egress.dist >= 30) {
    // Walking on from a stop reached on foot: one walk, straight from where the vehicle was left.
    const last = legs[legs.length - 1];
    if (last.type === 'walk') {
      legs.pop();
      clock = rideEnd;
      const dist = Math.round(haversine(last.from.lat, last.from.lon, to.lat, to.lon));
      const secs = walkSeconds(dist);
      legs.push(walk(last.from, point(to), secs, dist, clock));
      arrival = clock + secs;
    } else {
      legs.push(walk(stopInfo(g, r.stop), point(to), r.egress.secs, r.egress.dist, clock));
    }
  }
  for (const l of legs) delete l.depSecs;
  return finish(legs, leaveSecs, arrival, ids.join('>'));
}
