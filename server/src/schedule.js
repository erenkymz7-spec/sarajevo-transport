// Estimated vehicle positions from the timetable.
//
// There is no real-time data: every trip that should be running now (by the
// GTFS timetable and calendar) is placed on its route between the two stops
// it should be between, as if it ran exactly on time.

import { serviceActive } from './gtfs.js';
import { localClock } from './arrivals.js';
import { vehicleOnTrack } from './display.js';

/**
 * Trips running at `now`: [{ id, tripId, mode, patternId, along }].
 * `along` is the distance along the pattern's shape where the trip should be.
 */
export function runningTrips(model, now = Date.now()) {
  const out = [];
  // Yesterday's service day covers times past 24:00 (e.g. 24:30 = 00:30 today).
  for (const dayOffset of [-1, 0]) {
    const day = localClock(now, dayOffset);
    const t = localClock(now).seconds + (dayOffset === -1 ? 86_400 : 0);
    const active = new Map();
    for (const trip of model.tripTimes.values()) {
      const { times } = trip;
      if (t < times[0] || t >= times[times.length - 1]) continue;
      if (!active.has(trip.serviceId)) active.set(trip.serviceId, serviceActive(model, trip.serviceId, day.date, day.weekday));
      if (!active.get(trip.serviceId)) continue;
      const p = model.patterns.get(trip.patternId);
      let i = 0;
      while (i < times.length - 2 && times[i + 1] <= t) i++;
      const span = times[i + 1] - times[i];
      const f = span > 0 ? (t - times[i]) / span : 1;
      const along = p.stops[i].along + f * (p.stops[i + 1].along - p.stops[i].along);
      out.push({ id: trip.id, tripId: trip.id, mode: p.mode, patternId: p.id, along });
    }
  }
  return out;
}

/** Keeps `vehicles` up to date with the estimated position of every running trip. */
export class ScheduleFeed {
  /**
   * @param {object} opts
   * @param {() => object} opts.getModel  current GTFS model
   * @param {number} [opts.intervalMs]    how often positions are recomputed
   */
  constructor({ getModel, intervalMs = 5_000 }) {
    Object.assign(this, { getModel, intervalMs });
    this.vehicles = [];
    this.updatedAt = null;
    this.timer = null;
  }

  update(now = Date.now()) {
    const model = this.getModel();
    if (!model) return this.vehicles;
    const before = new Map(this.vehicles.map((v) => [v.id, v]));
    this.vehicles = runningTrips(model, now).map((v) => {
      const prev = before.get(v.id);
      const est = { ...v, prevAlong: prev && prev.patternId === v.patternId ? prev.along : null };
      const track = vehicleOnTrack(model, est);
      return { ...est, lat: track.lat, lon: track.lon, bearing: track.bearing, track };
    });
    this.updatedAt = now;
    return this.vehicles;
  }

  start() {
    const tick = () => {
      try {
        this.update();
      } catch (e) {
        console.error('Estimating positions failed:', e.message);
      }
      this.timer = setTimeout(tick, this.intervalMs);
    };
    tick();
  }

  stop() {
    clearTimeout(this.timer);
  }

  status() {
    return {
      ok: this.updatedAt != null,
      source: 'schedule',
      updatedAt: this.updatedAt ? new Date(this.updatedAt).toISOString() : null,
      vehicleCount: this.vehicles.length,
    };
  }
}
