// HTTP API. Plain node:http so the server has almost no dependencies.
import http from 'node:http';
import { haversine } from './geo.js';
import { estimatedArrivals, scheduledArrivals } from './arrivals.js';
import { normalizeName } from './text.js';
import { buildNetwork, clockIn, displayLine, patternDirection, upcomingStops } from './display.js';
import { createVoucherStore } from './vouchers.js';
import { planJourneys } from './planner.js';
import { searchPlaces } from './places.js';

// The network layer is the same for a whole GTFS model: build it once.
const networkCache = new WeakMap();

/**
 * @param {object} opts
 * @param {() => object} opts.getModel  current GTFS model
 * @param {{ vehicles: object[], status: () => object }} opts.feed  estimated vehicle positions
 * @param {ReturnType<typeof createVoucherStore>} [opts.vouchers]  DEMO top-up codes
 */
export function createApp({ getModel, feed, vouchers = createVoucherStore() }) {
  const json = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  };

  // Small JSON bodies only (top-up codes).
  const readJson = (req) =>
    new Promise((resolve) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 10_000) req.destroy();
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(body || '{}'));
        } catch {
          resolve(null);
        }
      });
      req.on('error', () => resolve(null));
    });

  const stopInfo = (model, stop) => {
    const lines = new Map();
    const toward = new Set();
    for (const { patternId, index } of model.stopPatterns.get(stop.id) ?? []) {
      const p = model.patterns.get(patternId);
      if (index < p.stops.length - 1) toward.add(p.to);
      lines.set(p.routeId, { routeId: p.routeId, line: p.shortName, mode: p.mode });
    }
    return {
      id: stop.id,
      name: stop.name,
      lat: stop.lat,
      lon: stop.lon,
      lines: [...lines.values()].sort((a, b) => a.line.localeCompare(b.line, 'bs', { numeric: true })),
      toward: [...toward],
    };
  };

  const routes = {
    'GET /health': (req, res) => json(res, 200, { ok: true, status: feed.status() }),

    // DEMO shop: sells a top-up code, as a kiosk would print on a receipt. No real money.
    'POST /api/demo/vouchers': async (req, res) => {
      const body = await readJson(req);
      const result = vouchers.create(Number(body?.amount));
      json(res, result.error ? 400 : 201, result);
    },

    // DEMO: the app redeems a code once and adds its amount to the balance.
    'POST /api/demo/vouchers/redeem': async (req, res) => {
      const body = await readJson(req);
      const result = vouchers.redeem(body?.code);
      json(res, result.error === 'not_found' ? 404 : result.error ? 409 : 200, result);
    },

    // /api/stops?q=bascarsija  or  /api/stops?lat=43.85&lon=18.41
    'GET /api/stops': (req, res, url) => {
      const model = getModel();
      const q = normalizeName(url.searchParams.get('q') ?? '');
      const lat = parseFloat(url.searchParams.get('lat'));
      const lon = parseFloat(url.searchParams.get('lon'));
      const limit = Math.min(50, parseInt(url.searchParams.get('limit') ?? '20', 10) || 20);
      let list = [...model.stops.values()].filter((s) => model.stopPatterns.has(s.id));
      if (q) list = list.filter((s) => normalizeName(s.name).includes(q));
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        list = list
          .map((s) => ({ s, d: haversine(lat, lon, s.lat, s.lon) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, limit)
          .map(({ s, d }) => ({ ...stopInfo(model, s), distanceM: Math.round(d) }));
      } else {
        list = list
          .sort((a, b) => a.name.localeCompare(b.name, 'bs'))
          .slice(0, limit)
          .map((s) => stopInfo(model, s));
      }
      json(res, 200, { stops: list });
    },

    'GET /api/stops/:id/arrivals': (req, res, url, { id }) => {
      const model = getModel();
      const stop = model.stops.get(id);
      if (!stop) return json(res, 404, { error: 'Stop not found' });
      json(res, 200, {
        stop: stopInfo(model, stop),
        // Vehicles already on their way, estimated from the timetable; time is Sarajevo clock time.
        approaching: estimatedArrivals(model, feed.vehicles, id).map((a) => ({ ...a, time: clockIn(a.etaSeconds) })),
        scheduled: scheduledArrivals(model, id),
        status: feed.status(),
      });
    },

    // Estimated vehicles on one route (for the map).
    'GET /api/routes/:id/vehicles': (req, res, url, { id }) => {
      const model = getModel();
      const vehicles = feed.vehicles
        .filter((v) => model.patterns.get(v.patternId)?.routeId === id)
        .map(({ id, mode, lat, lon, patternId }) => ({
          id, mode, lat, lon, headsign: model.patterns.get(patternId).headsign,
        }));
      json(res, 200, { vehicles, status: feed.status() });
    },

    // Every running trip with its estimated position, for the map.
    'GET /api/vehicles': (req, res) => {
      const model = getModel();
      const vehicles = feed.vehicles.map((v) => {
        const p = model.patterns.get(v.patternId);
        const next = p.stops.find((s) => s.along > v.along + 30);
        return {
          id: v.id,
          mode: v.mode,
          lat: v.lat,
          lon: v.lon,
          bearing: v.bearing,
          line: p.shortName,
          routeId: p.routeId,
          patternId: p.id,
          headsign: p.headsign,
          // inbound = towards Baščaršija; the map colours the two differently.
          direction: patternDirection(p),
          nextStop: next ? model.stops.get(next.stopId)?.name ?? null : null,
          // The vehicle on its drawn line, and the way it came since the last update.
          track: v.track,
        };
      });
      json(res, 200, { vehicles, status: feed.status() });
    },

    // One vehicle with the stops ahead of it: how many stops and when it gets
    // to each. The app finds the stop nearest the user itself, so the user's
    // location never leaves the phone.
    'GET /api/vehicles/:id': (req, res, url, { id }) => {
      const model = getModel();
      const v = feed.vehicles.find((x) => x.id === id);
      if (!v) return json(res, 404, { error: 'Vehicle not found' });
      const p = model.patterns.get(v.patternId);
      const { stops } = upcomingStops(model, v);
      json(res, 200, {
        vehicle: {
          id: v.id, mode: v.mode, lat: v.lat, lon: v.lon, bearing: v.bearing,
          line: p.shortName, routeId: p.routeId, patternId: p.id,
          headsign: p.headsign, direction: patternDirection(p),
        },
        stops,
        status: feed.status(),
      });
    },

    // Static map layer: every stop with its type, and tram/trolleybus lines.
    'GET /api/network': (req, res) => {
      const model = getModel();
      const rank = { tram: 3, trolleybus: 2, bus: 1 };
      const stops = [];
      for (const s of model.stops.values()) {
        const entries = model.stopPatterns.get(s.id);
        if (!entries) continue;
        let kind = 'bus';
        for (const { patternId } of entries) {
          const m = model.patterns.get(patternId).mode;
          if (rank[m] > rank[kind]) kind = m;
        }
        stops.push({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, kind });
      }
      // Tram and trolleybus track, each stretch drawn once and smoothed.
      if (!networkCache.has(model)) networkCache.set(model, buildNetwork(model));
      const lines = networkCache.get(model);
      res.setHeader?.('Cache-Control', 'max-age=3600');
      json(res, 200, { stops, lines });
    },

    // Places for the journey planner: /api/places?q=ilica
    'GET /api/places': (req, res, url) => {
      json(res, 200, { places: searchPlaces(getModel(), url.searchParams.get('q') ?? '') });
    },

    // Journeys between two points: /api/journeys?from=43.82,18.31&to=43.86,18.43
    // The points are used for this answer only; nothing is stored or logged.
    'GET /api/journeys': (req, res, url) => {
      const point = (v) => {
        const [lat, lon] = (v ?? '').split(',').map(Number);
        const ok = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat - 43.86) < 0.5 && Math.abs(lon - 18.4) < 0.7;
        return ok ? { lat, lon } : null;
      };
      const from = point(url.searchParams.get('from'));
      const to = point(url.searchParams.get('to'));
      if (!from || !to) return json(res, 400, { error: 'from and to must be lat,lon in the Sarajevo area' });
      const at = Number(url.searchParams.get('at'));
      json(res, 200, planJourneys(getModel(), from, to, Number.isFinite(at) && at > 0 ? { now: at } : {}));
    },

    // Line geometry and stops of one pattern (the route a vehicle is on).
    'GET /api/patterns/:id': (req, res, url, { id }) => {
      const model = getModel();
      const p = model.patterns.get(id);
      if (!p) return json(res, 404, { error: 'Pattern not found' });
      json(res, 200, {
        id: p.id, routeId: p.routeId, line: p.shortName, mode: p.mode, headsign: p.headsign,
        direction: patternDirection(p),
        coordinates: displayLine(p.polyline.points),
        stops: p.stops.map((s) => {
          const st = model.stops.get(s.stopId);
          return { id: s.stopId, name: st?.name, lat: st?.lat, lon: st?.lon };
        }),
      });
    },
  };

  const compiled = Object.entries(routes).map(([key, handler]) => {
    const [method, path] = key.split(' ');
    const names = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$');
    return { method, re, names, handler };
  });

  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }
    for (const r of compiled) {
      const m = r.method === req.method && url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      try {
        if (!getModel() && url.pathname !== '/health' && !url.pathname.startsWith('/api/demo/')) {
          return json(res, 503, { error: 'Timetable data is still loading' });
        }
        const done = r.handler(req, res, url, params);
        done?.catch?.((e) => {
          console.error(e);
          if (!res.headersSent) json(res, 500, { error: 'Internal error' });
        });
        return done;
      } catch (e) {
        console.error(e);
        return json(res, 500, { error: 'Internal error' });
      }
    }
    json(res, 404, { error: 'Not found' });
  });
}
