import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildModel, readFeedFiles } from '../src/gtfs.js';
import { ScheduleFeed } from '../src/schedule.js';
import { createApp } from '../src/app.js';
import { buildNetwork, patternDirection, smooth, upcomingStops, CENTER } from '../src/display.js';
import { haversine } from '../src/geo.js';

const model = buildModel(await readFeedFiles(fileURLToPath(new URL('./fixtures/mini-gtfs', import.meta.url))));

test('direction is towards or away from Baščaršija', () => {
  // The mini line runs west -> east, i.e. towards the centre at 18.43.
  assert.equal(patternDirection(model.patterns.get('SH1')), 'inbound');
  assert.equal(patternDirection(model.patterns.get('SH2')), 'outbound');
  assert.ok(CENTER.lon > 18.415);
});

test('the tram network has one clean line per direction', () => {
  const lines = buildNetwork(model);
  assert.deepEqual(lines.map((l) => l.direction).sort(), ['inbound', 'outbound']);
  for (const l of lines) {
    const [a, b] = [l.coordinates[0], l.coordinates.at(-1)];
    assert.ok(haversine(a[0], a[1], b[0], b[1]) > 1150, 'each covers the whole line');
    // Coordinates run in travel direction: inbound ends nearer the centre.
    const toCentre = (q) => haversine(q[0], q[1], CENTER.lat, CENTER.lon);
    assert.equal(toCentre(b) < toCentre(a), l.direction === 'inbound');
  }
  const single = buildNetwork(model, { byDirection: [] });
  assert.equal(single.length, 1, 'without the split, shared track is drawn once');
});

test('smoothing rounds corners but keeps the ends', () => {
  const pts = smooth([[0, 0], [0, 1], [1, 1]], 1);
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts.at(-1), [1, 1]);
  assert.ok(!pts.some(([x, y]) => x === 0 && y === 1), 'the sharp corner is cut');
});

// Thursday 08:01 in Sarajevo: T1 is between Prva and Druga.
const feedAt = () => {
  const feed = new ScheduleFeed({ getModel: () => model });
  feed.update(Date.parse('2026-12-10T08:01:00+01:00'));
  return feed;
};

test('upcoming stops count down and get later', () => {
  const [v] = feedAt().vehicles;
  const { stops, nearestIndex } = upcomingStops(model, v, { lat: 43.8502, lon: 18.4148 });
  assert.deepEqual(stops.map((s) => s.name), ['Druga', 'Treća', 'Četvrta']);
  assert.deepEqual(stops.map((s) => s.stopsAway), [1, 2, 3]);
  assert.ok(stops[0].etaSeconds < stops[1].etaSeconds && stops[1].etaSeconds < stops[2].etaSeconds);
  assert.match(stops[0].time, /^\d\d:\d\d$/);
  assert.equal(nearestIndex, 2, 'the user stands at Četvrta');
  assert.equal(upcomingStops(model, v, { lat: 44, lon: 19 }).nearestIndex, null, 'too far away');
});

test('GET /api/vehicles/:id returns the stops ahead, without asking where the user is', async (t) => {
  const server = createApp({ getModel: () => model, feed: feedAt() }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const r = await (await fetch(`${base}/api/vehicles/T1`)).json();
  assert.equal(r.vehicle.line, '3');
  assert.equal(r.vehicle.direction, 'inbound');
  assert.deepEqual(r.stops.map((s) => [s.name, s.stopsAway]), [['Druga', 1], ['Treća', 2], ['Četvrta', 3]]);
  assert.equal(r.nearestIndex, undefined, 'the app finds the nearest stop itself');
  assert.equal((await fetch(`${base}/api/vehicles/999`)).status, 404);
});

test('a vehicle is placed on its line, with the way it came', async () => {
  const { vehicleOnTrack } = await import('../src/display.js');
  const p = model.patterns.get('SH1');
  const t = vehicleOnTrack(model, { patternId: 'SH1', along: 600, prevAlong: 400 });
  const [a, b] = [p.polyline.points[0], p.polyline.points.at(-1)];
  // The mini line runs straight west -> east along one latitude.
  assert.ok(Math.abs(t.lat - a[0]) < 1e-4, 'on the line');
  assert.ok(t.lon > a[1] && t.lon < b[1]);
  assert.ok(Math.abs(t.bearing - 90) < 5, 'heading east');
  assert.ok(t.path.length >= 2);
  assert.ok(t.path[0][1] < t.path.at(-1)[1], 'path runs in travel order');
  assert.equal(vehicleOnTrack(model, { patternId: 'SH1', along: 600, prevAlong: 650 }).path, null, 'no path backwards');
  assert.equal(vehicleOnTrack(model, { patternId: null, along: null }), null);
});
