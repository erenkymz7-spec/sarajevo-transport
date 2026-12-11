import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildModel, readFeedFiles } from '../src/gtfs.js';
import { ScheduleFeed } from '../src/schedule.js';
import { createApp } from '../src/app.js';

const dir = fileURLToPath(new URL('./fixtures/mini-gtfs', import.meta.url));

test('HTTP API serves stops, estimated vehicles and arrivals', async (t) => {
  const model = buildModel(await readFeedFiles(dir));
  const feed = new ScheduleFeed({ getModel: () => model });
  // Thursday 08:01 in Sarajevo: T1 is between Prva and Druga.
  feed.update(Date.parse('2026-12-10T08:01:00+01:00'));
  const server = createApp({ getModel: () => model, feed }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const near = await (await fetch(`${base}/api/stops?lat=43.85&lon=18.41`)).json();
  assert.equal(near.stops[0].id, 'S3');
  assert.deepEqual(near.stops[0].lines.map((l) => l.line), ['3']);

  const search = await (await fetch(`${base}/api/stops?q=treca`)).json();
  assert.deepEqual(search.stops.map((s) => s.name), ['Treća']);

  const arr = await (await fetch(`${base}/api/stops/S3/arrivals`)).json();
  assert.equal(arr.approaching.length, 1);
  assert.equal(arr.approaching[0].stopsAway, 2);
  assert.match(arr.approaching[0].time, /^\d\d:\d\d$/);
  assert.equal(arr.status.source, 'schedule');
  assert.ok(Array.isArray(arr.scheduled));

  const veh = await (await fetch(`${base}/api/routes/R1/vehicles`)).json();
  assert.equal(veh.vehicles.length, 1);

  const pat = await (await fetch(`${base}/api/patterns/SH1`)).json();
  assert.equal(pat.stops.length, 4);
  assert.ok(Math.abs(pat.coordinates[0][0] - 43.85) < 1e-5 && Math.abs(pat.coordinates[0][1] - 18.4) < 1e-5);

  const all = await (await fetch(`${base}/api/vehicles`)).json();
  assert.equal(all.vehicles.length, 1);
  assert.equal(all.vehicles[0].id, 'T1');
  assert.equal(all.vehicles[0].line, '3');
  assert.equal(all.vehicles[0].nextStop, 'Druga');
  assert.equal(all.vehicles[0].direction, 'inbound');
  assert.ok(all.vehicles[0].track);

  const net = await (await fetch(`${base}/api/network`)).json();
  assert.equal(net.stops.length, 4);
  assert.ok(net.stops.every((s) => s.kind === 'tram'));
  assert.equal(net.lines.length, 2, 'one tram line per direction');

  assert.equal((await fetch(`${base}/api/stops/NOPE/arrivals`)).status, 404);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});
