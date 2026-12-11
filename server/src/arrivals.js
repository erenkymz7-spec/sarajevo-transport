// Arrivals at a stop: vehicles already on their way (estimated from the
// timetable) and scheduled departures.
import { serviceActive } from './gtfs.js';

const TZ = 'Europe/Sarajevo';

/** Local service-day info for a timestamp in Sarajevo time. */
export function localClock(ts = Date.now(), dayOffset = 0) {
  const d = new Date(ts + dayOffset * 86_400_000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23',
    }).formatToParts(d).map((p) => [p.type, p.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return {
    date: `${parts.year}${parts.month}${parts.day}`,
    weekday,
    seconds: +parts.hour * 3600 + +parts.minute * 60 + +parts.second,
  };
}

/** Scheduled seconds from the pattern's first stop at a given distance along it. */
export function offsetAtAlong(pattern, along) {
  const s = pattern.stops;
  if (along <= s[0].along) return s[0].offset;
  for (let i = 1; i < s.length; i++) {
    if (along <= s[i].along) {
      const span = s[i].along - s[i - 1].along;
      const t = span > 0 ? (along - s[i - 1].along) / span : 1;
      return s[i - 1].offset + t * (s[i].offset - s[i - 1].offset);
    }
  }
  return s.at(-1).offset;
}

// A vehicle within this distance before the stop counts as "at the stop".
const AT_STOP_M = 30;

/**
 * Arrivals at stopId of vehicles already on their way (estimated positions).
 * Returns [{ vehicleId, routeId, line, mode, headsign, stopsAway, etaSeconds, distanceM, lat, lon }]
 */
export function estimatedArrivals(model, vehicles, stopId) {
  const out = [];
  const entries = model.stopPatterns.get(stopId) ?? [];
  for (const { patternId, index } of entries) {
    if (index === 0) continue; // vehicles start here, they don't arrive
    const p = model.patterns.get(patternId);
    const target = p.stops[index];
    for (const v of vehicles) {
      if (v.patternId !== patternId || v.along == null) continue;
      const distanceM = target.along - v.along;
      if (distanceM < -AT_STOP_M) continue; // already passed
      // Stops still ahead of the vehicle, up to and including this one.
      let stopsAway = 0;
      for (let i = 1; i <= index; i++) {
        if (p.stops[i].along > v.along + AT_STOP_M) stopsAway++;
      }
      if (distanceM <= AT_STOP_M) stopsAway = 0;
      const eta = Math.max(0, Math.round(target.offset - offsetAtAlong(p, v.along)));
      out.push({
        vehicleId: v.id,
        tripId: v.tripId ?? v.id,
        routeId: p.routeId,
        line: p.shortName,
        mode: p.mode,
        headsign: p.headsign,
        stopsAway,
        etaSeconds: stopsAway === 0 ? 0 : eta,
        distanceM: Math.max(0, Math.round(distanceM)),
        lat: v.lat,
        lon: v.lon,
      });
    }
  }
  out.sort((a, b) => a.etaSeconds - b.etaSeconds || a.stopsAway - b.stopsAway);
  return out;
}

/** Scheduled departures from stopId in the next `windowSeconds`. */
export function scheduledArrivals(model, stopId, now = Date.now(), windowSeconds = 90 * 60, limit = 20) {
  const list = model.stopTimes.get(stopId) ?? [];
  const out = [];
  // Yesterday's service day covers times past 24:00 (e.g. 24:30 = 00:30 today).
  for (const dayOffset of [-1, 0]) {
    const day = localClock(now, dayOffset);
    const nowSec = localClock(now).seconds + (dayOffset === -1 ? 86_400 : 0);
    for (const st of list) {
      if (st.time < nowSec) continue;
      if (st.time > nowSec + windowSeconds) break;
      if (!serviceActive(model, st.serviceId, day.date, day.weekday)) continue;
      const p = model.patterns.get(st.patternId);
      out.push({
        tripId: st.tripId,
        routeId: p.routeId,
        line: p.shortName,
        mode: p.mode,
        headsign: p.headsign,
        inSeconds: st.time - nowSec,
        time: formatTime(st.time),
      });
    }
  }
  out.sort((a, b) => a.inSeconds - b.inSeconds);
  return out.slice(0, limit);
}

function formatTime(sec) {
  const h = Math.floor(sec / 3600) % 24;
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
