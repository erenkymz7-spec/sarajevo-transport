// Loads a GTFS feed (zip or folder) into the in-memory model the server uses.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { Polyline } from './geo.js';

export const ROUTE_TYPE_TO_MODE = { 0: 'tram', 3: 'bus', 11: 'trolleybus' };

/** Minimal RFC 4180 CSV parser returning an array of objects. */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows;
  const keys = header.map((h) => h.trim());
  return data.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

/** "25:03:10" -> seconds after midnight of the service day. */
export function parseTime(s) {
  const [h, m, sec] = s.split(':').map(Number);
  return h * 3600 + m * 60 + (sec || 0);
}

export async function readFeedFiles(source) {
  if (source.endsWith('.zip')) return unzipFeed(await readFile(source));
  const files = {};
  for (const name of await readdir(source)) {
    if (name.endsWith('.txt')) files[name] = await readFile(join(source, name), 'utf8');
  }
  return files;
}

export function unzipFeed(buffer) {
  const entries = unzipSync(new Uint8Array(buffer));
  const files = {};
  for (const [name, data] of Object.entries(entries)) {
    const base = name.split('/').pop();
    if (base.endsWith('.txt')) files[base] = strFromU8(data);
  }
  return files;
}

/**
 * Build the model:
 *  - stops: Map stop_id -> { id, name, lat, lon }
 *  - routes: Map route_id -> { id, shortName, longName, mode }
 *  - patterns: Map shape_id -> {
 *      id, routeId, mode, headsign, from, to, polyline, tripCount,
 *      stops: [{ stopId, along, offset }]   // offset = scheduled seconds from first stop
 *    }
 *  - stopPatterns: Map stop_id -> [{ patternId, index }]
 *  - stopTimes: Map stop_id -> [{ time, tripId, patternId, serviceId, index }]
 *  - services: Map service_id -> calendar row, serviceExceptions: Map date -> Map service_id -> type
 */
export function buildModel(files) {
  const need = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'];
  for (const n of need) if (!files[n]) throw new Error(`GTFS is missing ${n}`);

  const stops = new Map();
  for (const s of parseCsv(files['stops.txt'])) {
    stops.set(s.stop_id, { id: s.stop_id, name: s.stop_name, lat: +s.stop_lat, lon: +s.stop_lon });
  }

  const routes = new Map();
  for (const r of parseCsv(files['routes.txt'])) {
    routes.set(r.route_id, {
      id: r.route_id,
      shortName: r.route_short_name,
      longName: r.route_long_name,
      mode: ROUTE_TYPE_TO_MODE[r.route_type] ?? 'bus',
    });
  }

  const trips = new Map();
  for (const t of parseCsv(files['trips.txt'])) {
    trips.set(t.trip_id, {
      id: t.trip_id,
      routeId: t.route_id,
      serviceId: t.service_id,
      headsign: t.trip_headsign,
      shapeId: t.shape_id || `${t.route_id}::${t.trip_headsign}`,
    });
  }

  const tripStops = new Map();
  for (const st of parseCsv(files['stop_times.txt'])) {
    let list = tripStops.get(st.trip_id);
    if (!list) tripStops.set(st.trip_id, (list = []));
    list.push({
      stopId: st.stop_id,
      seq: +st.stop_sequence,
      time: parseTime(st.arrival_time || st.departure_time),
    });
  }
  for (const list of tripStops.values()) list.sort((a, b) => a.seq - b.seq);

  const shapePoints = new Map();
  if (files['shapes.txt']) {
    for (const p of parseCsv(files['shapes.txt'])) {
      let list = shapePoints.get(p.shape_id);
      if (!list) shapePoints.set(p.shape_id, (list = []));
      list.push({ lat: +p.shape_pt_lat, lon: +p.shape_pt_lon, seq: +p.shape_pt_sequence });
    }
    for (const list of shapePoints.values()) list.sort((a, b) => a.seq - b.seq);
  }

  // Group trips into patterns (one per shape); collect scheduled run times.
  const patterns = new Map();
  const runTimes = new Map(); // patternId -> array of per-trip offset arrays
  for (const trip of trips.values()) {
    const list = tripStops.get(trip.id);
    if (!list || list.length < 2) continue;
    const route = routes.get(trip.routeId);
    if (!route) continue;
    let p = patterns.get(trip.shapeId);
    if (!p) {
      const pts = shapePoints.get(trip.shapeId) ?? list.map((s) => stops.get(s.stopId)).filter(Boolean);
      if (pts.length < 2) continue;
      const [from, to] = splitHeadsign(trip.headsign, stops.get(list[0].stopId)?.name, stops.get(list.at(-1).stopId)?.name);
      p = {
        id: trip.shapeId,
        routeId: route.id,
        shortName: route.shortName,
        mode: route.mode,
        headsign: trip.headsign,
        from,
        to,
        polyline: new Polyline(pts),
        stops: list.map((s) => ({ stopId: s.stopId, along: 0, offset: 0 })),
        tripCount: 0,
      };
      patterns.set(p.id, p);
      runTimes.set(p.id, []);
    }
    p.tripCount++;
    if (list.length === p.stops.length) runTimes.get(p.id).push(list.map((s) => s.time - list[0].time));
  }

  for (const p of patterns.values()) {
    // Place each stop along the shape, never going backwards.
    let prev = 0;
    for (const s of p.stops) {
      const stop = stops.get(s.stopId);
      const hit = stop && p.polyline.project(stop.lat, stop.lon, { fromAlong: prev });
      s.along = hit ? hit.along : prev;
      prev = s.along;
    }
    // Median scheduled offset per stop.
    const runs = runTimes.get(p.id);
    p.stops.forEach((s, i) => {
      const vals = runs.map((r) => r[i]).sort((a, b) => a - b);
      s.offset = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
    });
  }

  const stopPatterns = new Map();
  for (const p of patterns.values()) {
    p.stops.forEach((s, index) => {
      let list = stopPatterns.get(s.stopId);
      if (!list) stopPatterns.set(s.stopId, (list = []));
      list.push({ patternId: p.id, index });
    });
  }

  // Every trip's scheduled time at each stop of its pattern (seconds of its
  // service day), for estimating where its vehicle is now.
  const tripTimes = new Map();
  for (const trip of trips.values()) {
    const list = tripStops.get(trip.id);
    const p = patterns.get(trip.shapeId);
    if (!list || !p || list.length !== p.stops.length) continue;
    tripTimes.set(trip.id, { id: trip.id, patternId: p.id, serviceId: trip.serviceId, times: list.map((s) => s.time) });
  }

  const stopTimes = new Map();
  for (const trip of trips.values()) {
    const list = tripStops.get(trip.id);
    if (!list || !patterns.has(trip.shapeId)) continue;
    list.forEach((s, index) => {
      if (index === list.length - 1) return; // no departures from the last stop
      let arr = stopTimes.get(s.stopId);
      if (!arr) stopTimes.set(s.stopId, (arr = []));
      arr.push({ time: s.time, tripId: trip.id, patternId: trip.shapeId, serviceId: trip.serviceId, index });
    });
  }
  for (const arr of stopTimes.values()) arr.sort((a, b) => a.time - b.time);

  const services = new Map();
  if (files['calendar.txt']) {
    for (const c of parseCsv(files['calendar.txt'])) services.set(c.service_id, c);
  }
  const serviceExceptions = new Map();
  if (files['calendar_dates.txt']) {
    for (const c of parseCsv(files['calendar_dates.txt'])) {
      if (!c.date) continue;
      let m = serviceExceptions.get(c.date);
      if (!m) serviceExceptions.set(c.date, (m = new Map()));
      m.set(c.service_id, c.exception_type);
    }
  }

  return { stops, routes, patterns, stopPatterns, stopTimes, tripTimes, services, serviceExceptions };
}

function splitHeadsign(headsign, firstStop, lastStop) {
  const parts = (headsign || '').split(/\s+[-–]\s+|\s*[-–]\s*(?=[A-ZČĆŠĐŽ])/u).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return [parts[0], parts.at(-1)];
  return [firstStop ?? '', lastStop ?? headsign ?? ''];
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Is the service running on a YYYYMMDD date (weekday 0 = Sunday)? */
export function serviceActive(model, serviceId, date, weekday) {
  const exc = model.serviceExceptions.get(date)?.get(serviceId);
  if (exc === '1') return true;
  if (exc === '2') return false;
  const c = model.services.get(serviceId);
  if (!c) return model.services.size === 0;
  if (date < c.start_date || date > c.end_date) return false;
  return c[WEEKDAYS[weekday]] === '1';
}
