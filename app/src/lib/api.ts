import Constants from 'expo-constants';

export type Mode = 'tram' | 'trolleybus' | 'bus';
/** inbound = towards Baščaršija (city centre), outbound = away from it. */
export type Direction = 'inbound' | 'outbound' | null;

export type Line = { routeId: string; line: string; mode: Mode };

export type Stop = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  lines: Line[];
  toward: string[];
  distanceM?: number;
};

/** A vehicle already on its way to the stop (position estimated from the timetable). */
export type ApproachingArrival = {
  vehicleId: string;
  tripId: string;
  routeId: string;
  line: string;
  mode: Mode;
  headsign: string;
  stopsAway: number;
  etaSeconds: number;
  distanceM: number;
  lat: number;
  lon: number;
  /** Arrival as Sarajevo clock time, e.g. "13:42". */
  time?: string;
};

export type ScheduledArrival = {
  tripId: string;
  routeId: string;
  line: string;
  mode: Mode;
  headsign: string;
  inSeconds: number;
  time: string;
};

/** Vehicle positions are estimated from the timetable (source "schedule"). */
export type FeedStatus = {
  ok: boolean;
  source: 'schedule';
  updatedAt: string | null;
  vehicleCount: number;
};

/** A running trip, placed where the timetable says it should be now. */
export type Vehicle = {
  id: string;
  mode: Mode;
  lat: number;
  lon: number;
  bearing: number | null;
  line: string | null;
  routeId: string | null;
  patternId: string | null;
  headsign: string | null;
  direction: Direction;
  nextStop: string | null;
  /** Position on the drawn line (track centre), and the way along it since the last update. */
  track: { lat: number; lon: number; bearing: number; path: [number, number][] | null } | null;
};

export type NetworkStop = { id: string; name: string; lat: number; lon: number; kind: Mode };
/** One stretch of tram or trolleybus track (shared track is drawn once). */
export type NetworkLine = { id: string; mode: Mode; direction: Direction; coordinates: [number, number][] };

export type UpcomingStop = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  stopsAway: number;
  etaSeconds: number;
  /** Arrival clock time in Sarajevo, "13:42". */
  time: string;
};

export type VehicleDetail = {
  vehicle: Omit<Vehicle, 'nextStop'>;
  stops: UpcomingStop[];
  status: FeedStatus;
};

export type Pattern = {
  id: string;
  routeId: string;
  line: string;
  mode: Mode;
  headsign: string;
  direction: Direction;
  coordinates: [number, number][];
  stops: { id: string; name: string; lat: number; lon: number }[];
};

export type Arrivals = {
  stop: Stop;
  approaching: ApproachingArrival[];
  scheduled: ScheduledArrival[];
  status: FeedStatus;
};

/**
 * Server address. Set EXPO_PUBLIC_API_URL for a deployed server.
 * In development we reuse the computer that runs `expo start`, port 8080,
 * so the phone reaches the local server without extra setup.
 */
function apiBase(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host || 'localhost'}:8080`;
}

async function get<T>(path: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${apiBase()}${path}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  searchStops: (q: string) => get<{ stops: Stop[] }>(`/api/stops?q=${encodeURIComponent(q)}`),
  vehicles: () => get<{ vehicles: Vehicle[]; status: FeedStatus }>('/api/vehicles'),
  network: () => get<{ stops: NetworkStop[]; lines: NetworkLine[] }>('/api/network'),
  vehicle: (id: string) => get<VehicleDetail>(`/api/vehicles/${encodeURIComponent(id)}`),
  pattern: (id: string) => get<Pattern>(`/api/patterns/${encodeURIComponent(id)}`),
  arrivals: (stopId: string) => get<Arrivals>(`/api/stops/${encodeURIComponent(stopId)}/arrivals`),
};
