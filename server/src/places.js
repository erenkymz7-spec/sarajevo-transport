// Place search for the journey planner: stops of one name close together
// (both sides of the street, platforms A/B) count as one place, and a few
// well-known places can be found by their Turkish or English names.

import { haversine } from './geo.js';
import { normalizeName } from './text.js';

/** Stops of one place are at most this far from its first stop. */
const SAME_PLACE_M = 500;

const ALIASES = [
  {
    keys: ['HAVALIMANI', 'HAVAALANI', 'AIRPORT', 'ZRACNA LUKA', 'AERODROM'],
    name: 'Havalimanı (Aerodrom)',
    test: (s) => /^Aerodrom\b/i.test(s.name),
  },
  {
    keys: ['ILICA'],
    name: null,
    test: (s) => /^Ilidža$|^Ilidža [AB]/i.test(s.name),
  },
  {
    keys: ['OTOGAR', 'OTOBUS TERMINALI', 'OTOBUS GARI', 'BUS STATION', 'AUTOBUSKA'],
    name: 'Otogar (Autobuska stanica)',
    test: (s) => /^Autobuska stanica/i.test(s.name),
  },
  {
    keys: ['TREN GARI', 'TREN ISTASYONU', 'GAR', 'TRAIN STATION', 'ZELJEZNICKA'],
    name: 'Tren garı (Željeznička stanica)',
    test: (s) => /^Željeznička stanica( Terminal)?$/i.test(s.name),
  },
];

/** "Ilidža A (Hr)" → "ilidza": the key stops of one place share. */
const placeKey = (name) =>
  (name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'dj')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+(a|b|i|ii|t|p)\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Name shown for a place: the shortest stop name without its A/B letter. */
const placeName = (stops) =>
  stops
    .map((s) => s.name.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+(A|B|I|II)\s*$/, '').trim())
    .sort((a, b) => a.length - b.length)[0];

function group(model, stops) {
  const places = [];
  for (const s of stops) {
    const key = placeKey(s.name);
    const p = places.find((x) => x.key === key && haversine(x.stops[0].lat, x.stops[0].lon, s.lat, s.lon) < SAME_PLACE_M);
    if (p) p.stops.push(s);
    else places.push({ key, stops: [s] });
  }
  return places.map(({ stops: list }) => {
    const lines = new Map();
    for (const s of list) {
      for (const { patternId } of model.stopPatterns.get(s.id) ?? []) {
        const pat = model.patterns.get(patternId);
        lines.set(`${pat.mode}:${pat.shortName}`, { line: pat.shortName, mode: pat.mode });
      }
    }
    const rank = { tram: 0, trolleybus: 1, bus: 2 };
    return {
      id: list.map((s) => s.id).join(','),
      name: placeName(list),
      lat: +(list.reduce((a, s) => a + s.lat, 0) / list.length).toFixed(6),
      lon: +(list.reduce((a, s) => a + s.lon, 0) / list.length).toFixed(6),
      lines: [...lines.values()].sort(
        (a, b) => rank[a.mode] - rank[b.mode] || a.line.localeCompare(b.line, 'bs', { numeric: true }),
      ),
    };
  });
}

/** Places matching what was typed, best first. */
export function searchPlaces(model, query, limit = 8) {
  const q = normalizeName(query);
  if (q.length < 2) return [];
  const served = [...model.stops.values()].filter((s) => model.stopPatterns.has(s.id));

  const out = [];
  for (const a of ALIASES) {
    if (!a.keys.some((k) => k.startsWith(q) || (q.length >= 4 && q.startsWith(k)))) continue;
    for (const p of group(model, served.filter(a.test))) out.push({ ...p, name: a.name ?? p.name, alias: true });
  }

  const matches = group(model, served.filter((s) => normalizeName(s.name).includes(q)));
  const starts = (p) => (normalizeName(p.name).startsWith(q) ? 0 : 1);
  matches.sort((a, b) => starts(a) - starts(b) || b.lines.length - a.lines.length);
  for (const p of matches) if (!out.some((o) => o.id === p.id)) out.push(p);
  return out.slice(0, limit).map(({ alias, ...p }) => p);
}
