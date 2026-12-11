import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildModel, readFeedFiles, parseCsv } from '../src/gtfs.js';
import { normalizeName } from '../src/text.js';
import { estimatedArrivals, scheduledArrivals } from '../src/arrivals.js';
import { ScheduleFeed, runningTrips } from '../src/schedule.js';

const fixture = (p) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const model = buildModel(await readFeedFiles(fixture('mini-gtfs')));

// Thursday 10 Dec 2026 in Sarajevo (UTC+1). T1 runs S1 08:00 -> S4 08:06.
const at = (hhmm, day = '2026-12-10') => Date.parse(`${day}T${hhmm}:00+01:00`);

test('CSV parser handles quotes and BOM', () => {
  const rows = parseCsv('﻿a,b\n"x, ""y""",2\r\n');
  assert.deepEqual(rows, [{ a: 'x, "y"', b: '2' }]);
});

test('stop names are compared loosely', () => {
  assert.equal(normalizeName('Otoka Terminal'), 'OTOKA');
  assert.equal(normalizeName('Marijin Dvor A (BUS)'), 'MARIJIN DVOR');
});

test('stops are placed in order along the shape', () => {
  const p = model.patterns.get('SH1');
  const alongs = p.stops.map((s) => s.along);
  assert.deepEqual([...alongs].sort((a, b) => a - b), alongs);
  assert.ok(Math.abs(alongs[3] - 1203) < 10, `line length ~1.2 km, got ${alongs[3]}`);
  assert.deepEqual(p.stops.map((s) => s.offset), [0, 120, 240, 360]);
});

test('a running trip is placed between the stops it should be between', () => {
  const [v, ...rest] = runningTrips(model, at('08:01'));
  assert.equal(rest.length, 0);
  assert.equal(v.tripId, 'T1');
  assert.equal(v.mode, 'tram');
  const [s1, s2] = model.patterns.get('SH1').stops;
  assert.ok(Math.abs(v.along - (s1.along + s2.along) / 2) < 1, 'half way from Prva to Druga at 08:01');
  assert.deepEqual(runningTrips(model, at('07:59')), [], 'not started yet');
  assert.deepEqual(runningTrips(model, at('08:30')), [], 'already finished');
  assert.deepEqual(runningTrips(model, at('09:03')).map((x) => x.tripId), ['T3'], 'the trip the other way');
});

test('running trips follow the calendar and the service day after midnight', () => {
  // 00:12 Friday: T2 (24:10 - 24:16) belongs to Thursday's service.
  assert.deepEqual(runningTrips(model, at('00:12', '2026-12-11')).map((x) => x.tripId), ['T2']);
  // Friday 11 Dec is cancelled in calendar_dates, so T1 does not run that morning.
  assert.deepEqual(runningTrips(model, at('08:01', '2026-12-11')), []);
  // Saturdays have no service.
  assert.deepEqual(runningTrips(model, at('08:01', '2026-12-12')), []);
});

test('the feed places vehicles on the track with the way they came', () => {
  const feed = new ScheduleFeed({ getModel: () => model });
  feed.update(at('08:01'));
  const [first] = feed.vehicles;
  assert.equal(first.track.path, null, 'no earlier position yet');
  assert.ok(Math.abs(first.lat - 43.85) < 1e-4 && first.lon > 18.4 && first.lon < 18.405);
  assert.ok(Math.abs(first.bearing - 90) < 5, 'heading east');
  feed.update(at('08:01') + 10_000);
  const [later] = feed.vehicles;
  assert.ok(later.along > first.along);
  assert.ok(later.track.path.length >= 2);
  assert.equal(feed.status().ok, true);
  assert.equal(feed.status().source, 'schedule');
  assert.equal(feed.status().vehicleCount, 1);
});

test('arrivals of vehicles on their way count stops and time', () => {
  const feed = new ScheduleFeed({ getModel: () => model });
  feed.update(at('08:01'));
  const [a] = estimatedArrivals(model, feed.vehicles, 'S3');
  assert.equal(a.stopsAway, 2);
  assert.equal(a.line, '3');
  assert.equal(a.tripId, 'T1');
  assert.ok(Math.abs(a.etaSeconds - 180) <= 5, `S3 is due at 08:04, eta ${a.etaSeconds}`);
  assert.deepEqual(estimatedArrivals(model, feed.vehicles, 'S1'), [], 'origin stop has no arrivals');
  feed.update(at('08:05'));
  assert.deepEqual(estimatedArrivals(model, feed.vehicles, 'S2'), [], 'already passed');
});

test('scheduled departures use the Sarajevo clock and calendar', () => {
  const now = at('07:55');
  const s1 = scheduledArrivals(model, 'S1', now);
  assert.equal(s1[0].time, '08:00');
  assert.equal(s1[0].inSeconds, 300);
  assert.deepEqual(scheduledArrivals(model, 'S4', now).map((x) => x.time), ['09:00']);
});

test('trips after midnight belong to the previous service day', () => {
  // 23:15 Thursday: T2 leaves S1 at 24:10 = 00:10.
  const late = scheduledArrivals(model, 'S1', at('23:15'));
  assert.equal(late[0].tripId, 'T2');
  assert.equal(late[0].time, '00:10');
  // 00:05 Friday: still Thursday's service, and Friday's service is cancelled.
  const after = scheduledArrivals(model, 'S1', at('00:05', '2026-12-11'));
  assert.deepEqual(after.map((x) => [x.tripId, x.inSeconds]), [['T2', 300]]);
});
