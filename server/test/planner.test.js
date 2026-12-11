import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildModel, readFeedFiles } from '../src/gtfs.js';
import { planJourneys } from '../src/planner.js';
import { searchPlaces } from '../src/places.js';
import { createApp } from '../src/app.js';

// Tram 1 runs west to east (A1 → A3). Bus 50 starts at B1, ~90 m from A3,
// and runs north (B1 → B3). A3 and B1 are both "Ilidža".
const files = {
  'stops.txt': `stop_id,stop_name,stop_lat,stop_lon
A1,Prva,43.8500,18.4000
A2,Druga,43.8500,18.4100
A3,Ilidža A,43.8500,18.4200
B1,Ilidža B,43.8508,18.4200
B2,Sjever,43.8600,18.4200
B3,Kraj,43.8700,18.4200`,
  'routes.txt': `route_id,route_short_name,route_long_name,route_type,agency_id
RA,1,"Prva - Ilidža",0,X
RB,50,"Ilidža - Kraj",3,X`,
  'trips.txt': `route_id,service_id,trip_id,trip_headsign,shape_id
RA,ALL,TA1,Prva - Ilidža,SA
RA,ALL,TA2,Prva - Ilidža,SA
RB,ALL,TB0,Ilidža - Kraj,SB
RB,ALL,TB1,Ilidža - Kraj,SB`,
  'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence
TA1,08:00:00,08:00:00,A1,1
TA1,08:05:00,08:05:00,A2,2
TA1,08:10:00,08:10:00,A3,3
TA2,08:30:00,08:30:00,A1,1
TA2,08:35:00,08:35:00,A2,2
TA2,08:40:00,08:40:00,A3,3
TB0,08:11:00,08:11:00,B1,1
TB0,08:16:00,08:16:00,B2,2
TB0,08:21:00,08:21:00,B3,3
TB1,08:15:00,08:15:00,B1,1
TB1,08:20:00,08:20:00,B2,2
TB1,08:25:00,08:25:00,B3,3`,
  'calendar.txt': `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
ALL,1,1,1,1,1,1,1,20200101,20991231`,
};
const model = buildModel(files);
const at = (hhmm) => Date.parse(`2026-12-10T${hhmm}:00+01:00`);
const point = (id) => ({ lat: model.stops.get(id).lat, lon: model.stops.get(id).lon });

test('a journey with a transfer: tram, short walk, bus', () => {
  const { journeys } = planJourneys(model, point('A1'), point('B3'), { now: at('07:55') });
  const j = journeys[0];
  assert.equal(j.departure, '08:00');
  assert.equal(j.arrival, '08:25');
  assert.equal(j.rides, 2);
  assert.deepEqual(j.legs.map((l) => l.type), ['ride', 'walk', 'ride']);
  const [tram, walk, bus] = j.legs;
  assert.deepEqual([tram.line, tram.mode, tram.from.name, tram.to.name, tram.stops], ['1', 'tram', 'Prva', 'Ilidža A', 2]);
  // The 08:11 bus leaves before you can walk over; the 08:15 one is taken.
  assert.deepEqual([bus.line, bus.departure, bus.from.name], ['50', '08:15', 'Ilidža B']);
  assert.ok(walk.distanceM > 80 && walk.distanceM < 100);
  assert.ok(tram.coordinates.length >= 2);
});

test('walking to the first stop is part of the journey', () => {
  const near = { lat: 43.8530, lon: 18.4000 }; // ~330 m north of A1
  const { journeys } = planJourneys(model, near, point('A3'), { now: at('07:50') });
  const j = journeys.find((x) => x.rides === 1);
  assert.equal(j.legs[0].type, 'walk');
  assert.equal(j.legs[1].departure, '08:00');
  assert.ok(j.departure < '08:00');
});

test('later departures are offered too, and nothing after service ends', () => {
  const { journeys } = planJourneys(model, point('A1'), point('A3'), { now: at('07:55') });
  assert.deepEqual(journeys.filter((j) => j.rides).map((j) => j.departure), ['08:00', '08:30']);
  assert.equal(planJourneys(model, point('A1'), point('B3'), { now: at('09:00') }).journeys.length, 0);
});

test('places: stops of one name are one place; Turkish names work', () => {
  const [p] = searchPlaces(model, 'ılıca');
  assert.equal(p.name, 'Ilidža');
  assert.deepEqual(p.lines.map((l) => l.line), ['1', '50']);
  assert.equal(p.id.split(',').length, 2);
  assert.equal(searchPlaces(model, 'druga')[0].name, 'Druga');
  assert.deepEqual(searchPlaces(model, 'x'), []);
});

test('HTTP: /api/places and /api/journeys', async (t) => {
  const mini = buildModel(await readFeedFiles(fileURLToPath(new URL('./fixtures/mini-gtfs', import.meta.url))));
  const server = createApp({ getModel: () => mini, feed: { status: () => ({}) } }).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const places = await (await fetch(`${base}/api/places?q=treca`)).json();
  assert.equal(places.places[0].name, 'Treća');

  const ts = Date.parse('2026-12-10T07:55:00+01:00');
  const r = await (await fetch(`${base}/api/journeys?from=43.85,18.40&to=43.85,18.415&at=${ts}`)).json();
  const ride = r.journeys.find((j) => j.rides === 1);
  assert.equal(ride.legs[0].line, '3');
  assert.equal(ride.departure, '08:00');

  assert.equal((await fetch(`${base}/api/journeys?from=1,2&to=43.85,18.4`)).status, 400);
});
