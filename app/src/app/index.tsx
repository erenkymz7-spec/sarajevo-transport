import * as Location from 'expo-location';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import MapView, { Circle, Polyline, type Region } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { JourneyPanel } from '@/components/JourneyPanel';
import { StopDot, TrackLine } from '@/components/MapLayers';
import { ColorDot, ModeDot, StopLabel, VehicleMarker, shownPositions } from '@/components/MapMarkers';
import { type Endpoint, PlannerBox, endpointName } from '@/components/PlannerBox';
import { StopPanel } from '@/components/StopPanel';
import { VehiclePanel } from '@/components/VehiclePanel';
import { api, type FeedStatus, type Journey, type Mode, type NetworkLine, type NetworkStop, type Pattern, type Vehicle } from '@/lib/api';
import { DIRECTION_LABELS, LINE_COLORS, MODE_COLORS, TRAM_DIRECTION_COLORS, vehicleColor } from '@/lib/format';
import { TRACK_SIDE_M, offsetLine } from '@/lib/geometry';
import { theme } from '@/lib/theme';

const SARAJEVO: Region = { latitude: 43.8563, longitude: 18.4082, latitudeDelta: 0.06, longitudeDelta: 0.06 };
// Stops are only drawn when zoomed in enough, to keep the map fast.
const STOPS_MAX_DELTA = 0.025;
// Buses (many, and without drawn lines) show in "all" only when zoomed in this far.
const BUSES_MAX_DELTA = 0.045;
const MAX_STOPS = 300;
// Stops are drawn as map circles (they stay put while zooming, unlike
// marker views). Their radius is in metres: at most STOP_RADIUS_M, so they
// shrink when zoomed out, and about STOP_RADIUS_PT on screen when zoomed in,
// so neighbouring stops don't run into each other.
const STOP_RADIUS_M = 9;
const STOP_RADIUS_PT = 7;
// Stop names show when zoomed in this far; A/B stops of one name share a label.
const NAMES_MAX_DELTA = 0.006;
const SAME_STOP_M = 150;
// Vehicles are asked for often so their movement starts soon after the
// server sees it; the markers then glide over the time between updates.
const VEHICLE_POLL_MS = 3_000;
const CASING = '#0A0F15';
// A vehicle marker's own press, if it arrives, wins over the map tap.
const MARKER_TAP_GRACE_MS = 700;
// What counts as a tap (not a drag or pinch) on the map.
const TAP_MAX_MS = 450;
const TAP_MAX_MOVE_PT = 10;
// A tap on the map picks the nearest vehicle or stop within this many
// points, so small markers are easy to hit even if the marker itself does
// not report the tap.
const VEHICLE_TAP_PT = 30;
const STOP_TAP_PT = 24;

/** Metres between two points (good enough for a few hundred metres). */
function distanceM(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dx = (lon2 - lon1) * 111_320 * Math.cos((lat1 * Math.PI) / 180);
  const dy = (lat2 - lat1) * 110_540;
  return Math.hypot(dx, dy);
}

const DIRECTION_LINE_COLORS = {
  inbound: 'rgba(47, 128, 237, 0.9)',
  outbound: 'rgba(179, 107, 255, 0.9)',
} as const;

function lineColor(mode: Mode, direction: 'inbound' | 'outbound' | null) {
  return mode === 'tram' && direction ? DIRECTION_LINE_COLORS[direction] : LINE_COLORS[mode];
}

type LatLng = { latitude: number; longitude: number };
const toLatLng = (c: [number, number][]): LatLng[] => c.map(([latitude, longitude]) => ({ latitude, longitude }));

type Filter = 'all' | Mode;
type Planner = { from: Endpoint | null; to: Endpoint | null; field: 'from' | 'to' | null };
type Point = { lat: number; lon: number };

/** A journey end from a link: "me", or "lat,lon" with a name. */
function endpointFromLink(value: string | undefined, name: string | undefined): Endpoint | null {
  if (value === 'me') return { kind: 'me' };
  const [lat, lon] = (value ?? '').split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { kind: 'place', place: { id: `link:${value}`, name: name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon, lines: [] } };
}
type Selection = { type: 'stop'; stop: NetworkStop } | { type: 'vehicle'; id: string } | null;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Hepsi' },
  { key: 'tram', label: 'Tramvay' },
  { key: 'trolleybus', label: 'Troleybüs' },
  { key: 'bus', label: 'Otobüs' },
];

const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'dj').toLowerCase();

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const map = useRef<MapView>(null);
  // True for a moment after a vehicle marker reports its own press.
  const markerPressed = useRef(false);
  const touch = useRef<{ x: number; y: number; at: number } | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [region, setRegion] = useState<Region>(SARAJEVO);
  const [stops, setStops] = useState<(NetworkStop & { center: LatLng })[]>([]);
  const [lines, setLines] = useState<NetworkLine[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [serverDown, setServerDown] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selection, setSelection] = useState<Selection>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const [query, setQuery] = useState('');
  const [userLocation, setUserLocation] = useState<{ lat: number; lon: number } | null>(null);
  // Journey planner: the two ends, the answer for them, and which option is shown.
  // A link like saraybosnaulasim://?from=me&to=43.8597,18.4313&toName=Baščaršija opens a journey.
  const link = useLocalSearchParams<{ from?: string; to?: string; fromName?: string; toName?: string }>();
  const plannerFromLink = (): Planner | null => {
    const to = endpointFromLink(link.to, link.toName);
    return to ? { from: endpointFromLink(link.from ?? 'me', link.fromName), to, field: null } : null;
  };
  const [planner, setPlanner] = useState<Planner | null>(plannerFromLink);
  // A new link while the app is open replaces the journey.
  const linkKey = `${link.from}|${link.to}|${link.fromName}|${link.toName}`;
  const [seenLink, setSeenLink] = useState(linkKey);
  if (linkKey !== seenLink) {
    setSeenLink(linkKey);
    const next = plannerFromLink();
    if (next) setPlanner(next);
  }
  const [plan, setPlan] = useState<{ key: string; journeys: Journey[] | null; error: boolean } | null>(null);
  const [planView, setPlanView] = useState({ key: '', chosen: 0, detail: false });

  // Your position, for "how many stops until the stop nearest me".
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let alive = true;
    Location.requestForegroundPermissionsAsync()
      .then(({ status: perm }) => {
        if (perm !== 'granted' || !alive) return;
        return Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 25 },
          (pos) => setUserLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        ).then((s) => {
          if (alive) sub = s;
          else s.remove();
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
      sub?.remove();
    };
  }, []);

  // Static network (stops and tram/trolleybus lines), retried until it loads.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api
        .network()
        .then((n) => {
          if (!alive) return;
          setStops(n.stops.map((s) => ({ ...s, center: { latitude: s.lat, longitude: s.lon } })));
          setLines(n.lines);
        })
        .catch(() => {
          if (alive) timer = setTimeout(load, 5000);
        });
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  // Vehicles (positions estimated from the timetable), asked for every few seconds.
  useEffect(() => {
    let alive = true;
    let lastUpdate: string | null | undefined;
    const load = () =>
      api
        .vehicles()
        .then((r) => {
          if (!alive) return;
          // The server recomputes positions every few seconds; unchanged
          // answers are skipped.
          if (r.status.updatedAt !== lastUpdate) {
            lastUpdate = r.status.updatedAt;
            setVehicles(r.vehicles);
            setStatus(r.status);
          }
          setServerDown(false);
        })
        .catch(() => alive && setServerDown(true));
    load();
    const t = setInterval(load, VEHICLE_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  // Metres per screen point at the current zoom (for tap distances).
  const mpp = (region.longitudeDelta * 111_320 * Math.cos((region.latitude * Math.PI) / 180)) / screenWidth;
  // Metres per point in steps of √2, so stop sizes only change on real zooms.
  const mppStep = Math.SQRT2 ** Math.round(Math.log(mpp) / Math.log(Math.SQRT2));
  const stopRadius = Math.min(STOP_RADIUS_M, STOP_RADIUS_PT * mppStep);
  // Each direction sits on its own side of the track.
  const sideM = TRACK_SIDE_M;
  const lineShapes = useMemo(
    () =>
      lines.map((l) => ({
        id: l.id,
        mode: l.mode,
        color: lineColor(l.mode, l.direction),
        coords: l.direction ? offsetLine(toLatLng(l.coordinates), sideM) : toLatLng(l.coordinates),
      })),
    [lines, sideM],
  );

  const selectedVehicle = selection?.type === 'vehicle' ? vehicles.find((v) => v.id === selection.id) ?? null : null;
  const selectedPatternId = selectedVehicle?.patternId ?? null;
  // The loaded route, if it is still the selected vehicle's.
  const shownPattern = pattern && pattern.id === selectedPatternId ? pattern : null;
  const selectedStop = selection?.type === 'stop' ? selection.stop : null;
  const patternCoords = useMemo(() => {
    if (!shownPattern) return null;
    const c = toLatLng(shownPattern.coordinates);
    return shownPattern.direction ? offsetLine(c, sideM) : c;
  }, [shownPattern, sideM]);

  // ---- Journey planner ----
  const pointOf = (e: Endpoint | null): Point | null =>
    !e ? null : e.kind === 'me' ? userLocation : { lat: e.place.lat, lon: e.place.lon };
  const fromPt = pointOf(planner?.from ?? null);
  const toPt = pointOf(planner?.to ?? null);
  const needsLocation = !!planner && (planner.from?.kind === 'me' || planner.to?.kind === 'me') && !userLocation;
  // Your position is rounded to ~100 m (so walking doesn't ask again every
  // few steps); places are exact. The key carries the points to ask for.
  const planKey = fromPt && toPt
    ? [fromPt, toPt]
        .map((p, i) => {
          const me = (i === 0 ? planner?.from : planner?.to)?.kind === 'me';
          return `${p.lat.toFixed(me ? 3 : 5)},${p.lon.toFixed(me ? 3 : 5)}`;
        })
        .join('|')
    : null;

  useEffect(() => {
    if (!planKey) return;
    const [from, to] = planKey.split('|').map((x) => {
      const [lat, lon] = x.split(',').map(Number);
      return { lat, lon };
    });
    let alive = true;
    api
      .journeys(from, to)
      .then((r) => alive && setPlan({ key: planKey, journeys: r.journeys, error: false }))
      .catch(() => alive && setPlan({ key: planKey, journeys: null, error: true }));
    return () => {
      alive = false;
    };
  }, [planKey]);

  const planLoading = !!planKey && plan?.key !== planKey;
  const journeys = planKey && plan?.key === planKey ? plan.journeys : null;
  const view = planView.key === planKey ? planView : { key: planKey ?? '', chosen: 0, detail: false };
  const shownJourney = planner && journeys && journeys.length ? journeys[Math.min(view.chosen, journeys.length - 1)] : null;

  const journeyShapes = useMemo(
    () =>
      shownJourney?.legs.map((l) => ({
        walk: l.type === 'walk',
        color: l.type === 'ride' ? vehicleColor(l.mode, l.direction) : 'white',
        coords: toLatLng(l.coordinates),
      })) ?? [],
    [shownJourney],
  );
  const journeyStops = useMemo(
    () =>
      shownJourney?.legs.flatMap((l) =>
        l.type === 'ride'
          ? [{ latitude: l.from.lat, longitude: l.from.lon }, { latitude: l.to.lat, longitude: l.to.lon }]
          : [],
      ) ?? [],
    [shownJourney],
  );
  const journeyPatterns = useMemo(
    () => new Set(shownJourney?.legs.flatMap((l) => (l.type === 'ride' ? [l.patternId] : [])) ?? []),
    [shownJourney],
  );

  // Show the whole journey, between the planner box and the panel.
  const topInset = insets.top;
  useEffect(() => {
    if (!shownJourney) return;
    const coords = shownJourney.legs.flatMap((l) => toLatLng(l.coordinates));
    map.current?.fitToCoordinates(coords, {
      edgePadding: { top: topInset + 140, bottom: 470, left: 50, right: 50 },
      animated: true,
    });
  }, [shownJourney, topInset]);

  const openPlanner = () => {
    setSelection(null);
    setQuery('');
    setPlanner({ from: userLocation ? { kind: 'me' } : null, to: null, field: userLocation ? 'to' : 'from' });
  };

  // Draw the route of the selected vehicle.
  useEffect(() => {
    if (!selectedPatternId) return;
    let alive = true;
    api.pattern(selectedPatternId).then((p) => alive && setPattern(p)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [selectedPatternId]);

  // Only vehicles on (or just off) the screen are drawn: with buses there are
  // up to ~200. Zoomed out to the whole city, buses show only when chosen.
  const shownVehicles = useMemo(() => {
    const { latitude, longitude, latitudeDelta, longitudeDelta } = region;
    const busesToo = filter === 'bus' || latitudeDelta <= BUSES_MAX_DELTA;
    const onJourney = journeyPatterns.size > 0;
    return vehicles.filter(
      (v) =>
        (onJourney
          ? v.patternId != null && journeyPatterns.has(v.patternId)
          : filter === 'all' ? v.mode !== 'bus' || busesToo : v.mode === filter) &&
        Math.abs(v.lat - latitude) < latitudeDelta * 0.75 &&
        Math.abs(v.lon - longitude) < longitudeDelta * 0.75,
    );
  }, [vehicles, filter, region, journeyPatterns]);
  const shownLines = useMemo(
    () => (filter === 'all' ? lineShapes : lineShapes.filter((l) => l.mode === filter)),
    [lineShapes, filter],
  );

  const shownStops = useMemo(() => {
    if (region.latitudeDelta > STOPS_MAX_DELTA) return [];
    const { latitude, longitude, latitudeDelta, longitudeDelta } = region;
    return stops
      .filter(
        (s) =>
          (filter === 'all' || s.kind === filter) &&
          // A generous margin, so panning doesn't make stops pop in and out.
          Math.abs(s.lat - latitude) < latitudeDelta * 0.9 &&
          Math.abs(s.lon - longitude) < longitudeDelta * 0.9,
      )
      .slice(0, MAX_STOPS);
  }, [stops, region, filter]);

  // One label per stop name (both sides of the street share it), on screen only.
  const stopLabels = useMemo(() => {
    if (region.latitudeDelta > NAMES_MAX_DELTA) return [];
    const { latitude, longitude, latitudeDelta, longitudeDelta } = region;
    const groups: { name: string; lat: number; lon: number; n: number }[] = [];
    for (const s of shownStops) {
      if (Math.abs(s.lat - latitude) > latitudeDelta * 0.5 || Math.abs(s.lon - longitude) > longitudeDelta * 0.5) continue;
      const g = groups.find((x) => x.name === s.name && distanceM(x.lat / x.n, x.lon / x.n, s.lat, s.lon) < SAME_STOP_M);
      if (g) {
        g.lat += s.lat;
        g.lon += s.lon;
        g.n++;
      } else groups.push({ name: s.name, lat: s.lat, lon: s.lon, n: 1 });
    }
    return groups.map((g) => ({
      key: `${g.name}@${(g.lat / g.n).toFixed(4)},${(g.lon / g.n).toFixed(4)}`,
      name: g.name,
      latitude: g.lat / g.n,
      longitude: g.lon / g.n,
    }));
  }, [shownStops, region]);

  const results = useMemo(() => {
    const q = fold(query.trim());
    if (q.length < 2) return [];
    return stops.filter((s) => fold(s.name).includes(q)).slice(0, 8);
  }, [query, stops]);

  const selectVehicle = useCallback((v: Vehicle) => {
    markerPressed.current = true;
    setTimeout(() => (markerPressed.current = false), MARKER_TAP_GRACE_MS);
    setSelection({ type: 'vehicle', id: v.id });
  }, []);

  // The tapped vehicle or stop (nearest within a finger's width), or nothing.
  const handleMapTap = ({ latitude, longitude }: LatLng) => {
    if (markerPressed.current || planner) return;
    let bestVehicle: Vehicle | null = null;
    let best = VEHICLE_TAP_PT * mpp;
    for (const v of shownVehicles) {
      const at = shownPositions.get(v.id) ?? { latitude: v.lat, longitude: v.lon };
      const d = distanceM(latitude, longitude, at.latitude, at.longitude);
      if (d < best) [best, bestVehicle] = [d, v];
    }
    if (bestVehicle) return setSelection({ type: 'vehicle', id: bestVehicle.id });
    let bestStop: NetworkStop | null = null;
    best = STOP_TAP_PT * mpp;
    for (const s of shownStops) {
      const d = distanceM(latitude, longitude, s.lat, s.lon);
      if (d < best) [best, bestStop] = [d, s];
    }
    setSelection(bestStop ? { type: 'stop', stop: bestStop } : null);
  };

  // Taps are read from the raw touches on the map, not from the map's press
  // events, which don't reliably arrive for taps near markers.
  const onTouchStart = (e: GestureResponderEvent) => {
    const { touches, pageX, pageY, timestamp } = e.nativeEvent;
    touch.current = touches.length > 1 ? null : { x: pageX, y: pageY, at: timestamp };
  };
  const onTouchMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    const { touches, pageX, pageY } = e.nativeEvent;
    if (t && (touches.length > 1 || Math.hypot(pageX - t.x, pageY - t.y) > TAP_MAX_MOVE_PT)) touch.current = null;
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    const t = touch.current;
    touch.current = null;
    const { pageX, pageY, timestamp } = e.nativeEvent;
    if (!t || timestamp - t.at > TAP_MAX_MS || Math.hypot(pageX - t.x, pageY - t.y) > TAP_MAX_MOVE_PT) return;
    // The map fills the screen, so screen points are map points.
    const fallback = {
      latitude: region.latitude + (0.5 - pageY / screenHeight) * region.latitudeDelta,
      longitude: region.longitude + (pageX / screenWidth - 0.5) * region.longitudeDelta,
    };
    (map.current?.coordinateForPoint({ x: pageX, y: pageY }) ?? Promise.reject())
      .catch(() => fallback)
      .then(handleMapTap);
  };

  const goToStop = (stop: NetworkStop) => {
    Keyboard.dismiss();
    setQuery('');
    setSelection({ type: 'stop', stop });
    map.current?.animateToRegion({ latitude: stop.lat, longitude: stop.lon, latitudeDelta: 0.008, longitudeDelta: 0.008 }, 500);
  };

  const locateMe = async () => {
    const { status: perm } = await Location.requestForegroundPermissionsAsync();
    if (perm !== 'granted') return;
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    map.current?.animateToRegion(
      { latitude: pos.coords.latitude, longitude: pos.coords.longitude, latitudeDelta: 0.012, longitudeDelta: 0.012 },
      500,
    );
  };

  const banner = serverDown
    ? 'Sunucuya ulaşılamıyor. Bilgisayarda sunucu açık mı?'
    : status && !status.ok
      ? 'Araç konumları şu an hesaplanamıyor.'
      : null;

  return (
    <View style={styles.container}>
      <View
        style={StyleSheet.absoluteFill}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => (touch.current = null)}
      >
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        rotateEnabled={false}
        pitchEnabled={false}
        initialRegion={SARAJEVO}
        userInterfaceStyle="dark"
        showsUserLocation
        showsPointsOfInterests={false}
        showsCompass={false}
        toolbarEnabled={false}
        onRegionChangeComplete={setRegion}
        // Backup for the touch handling above; the same tap gives the same answer.
        onPress={(e) => handleMapTap(e.nativeEvent.coordinate)}
      >
        {/* Track: a dark casing under a coloured core, one line per direction. */}
        {shownLines.map((l) => (
          <TrackLine key={`c-${l.id}`} coords={l.coords} color={CASING} width={6.5} zIndex={1} />
        ))}
        {shownLines.map((l) => (
          <TrackLine key={l.id} coords={l.coords} color={l.color} width={shownPattern || shownJourney ? 2.5 : 3.2} zIndex={2} />
        ))}
        {patternCoords && (
          <>
            <Polyline coordinates={patternCoords} strokeColor={CASING} strokeWidth={9} zIndex={4} />
            <Polyline coordinates={patternCoords} strokeColor={theme.accent} strokeWidth={5} zIndex={5} />
          </>
        )}
        {/* The chosen journey: rides in their line colour, walks dotted. */}
        {journeyShapes.map((l, i) =>
          l.walk ? (
            <Polyline key={`j${i}`} coordinates={l.coords} strokeColor="white" strokeWidth={3} lineDashPattern={[2, 6]} zIndex={8} />
          ) : (
            <Polyline key={`j${i}`} coordinates={l.coords} strokeColor={CASING} strokeWidth={10} zIndex={8} />
          ),
        )}
        {journeyShapes.map((l, i) =>
          l.walk ? null : <Polyline key={`jc${i}`} coordinates={l.coords} strokeColor={l.color} strokeWidth={6} zIndex={9} />,
        )}
        {journeyStops.map((c, i) => (
          <Circle key={`js${i}`} center={c} radius={stopRadius * 1.3} fillColor={CASING} strokeColor="white" strokeWidth={3} zIndex={10} />
        ))}
        {shownJourney && fromPt && (
          <Circle center={{ latitude: fromPt.lat, longitude: fromPt.lon }} radius={stopRadius * 1.6} fillColor="white" strokeColor={CASING} strokeWidth={3} zIndex={11} />
        )}
        {shownJourney && toPt && (
          <Circle center={{ latitude: toPt.lat, longitude: toPt.lon }} radius={stopRadius * 1.6} fillColor={theme.accent} strokeColor={CASING} strokeWidth={3} zIndex={11} />
        )}
        {/* Stops: a coloured dot with a white ring. */}
        {shownStops.map((s) => (
          <StopDot key={s.id} center={s.center} radius={stopRadius} color={MODE_COLORS[s.kind]} />
        ))}
        {selectedStop && (
          <Circle
            center={{ latitude: selectedStop.lat, longitude: selectedStop.lon }}
            radius={stopRadius * 1.8}
            fillColor="rgba(255,255,255,0.25)"
            strokeColor="white"
            strokeWidth={4}
            zIndex={7}
          />
        )}
        {stopLabels.map((l) => (
          <StopLabel key={l.key} name={l.name} latitude={l.latitude} longitude={l.longitude} />
        ))}
        {shownVehicles.map((v) => (
          <VehicleMarker key={v.id} vehicle={v} selected={selectedVehicle?.id === v.id} onPress={selectVehicle} />
        ))}
      </MapView>
      </View>

      {/* Search, or the journey planner */}
      <View style={[styles.top, { top: insets.top + 8 }]}>
        {planner ? (
          <PlannerBox
            from={planner.from}
            to={planner.to}
            initialField={planner.field}
            onChange={(from, to) => setPlanner({ from, to, field: null })}
            onClose={() => setPlanner(null)}
          />
        ) : (
        <View style={styles.search}>
          <Text style={styles.searchIcon}>⌕</Text>
          <TextInput
            style={styles.searchInput}
            placeholder="Durak ara"
            placeholderTextColor={theme.muted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>
        )}
        {!planner && results.length > 0 && (
          <View style={styles.results}>
            {results.map((s) => (
              <Pressable key={s.id} style={styles.result} onPress={() => goToStop(s)}>
                <ModeDot mode={s.kind} />
                <Text style={styles.resultText}>{s.name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {banner && <Text style={styles.banner}>{banner}</Text>}
      </View>

      {/* Tickets and cards (demo) */}
      {!planner && (
      <Pressable
        style={[styles.walletBtn, { bottom: insets.bottom + (planner ? 420 : selectedVehicle ? 470 : selection ? 330 : 190) }]}
        onPress={() => router.push('/wallet')}
      >
        <Text style={styles.walletText}>🎫 Biletlerim</Text>
      </Pressable>
      )}

      {/* Locate me */}
      <Pressable
        style={[styles.fab, { bottom: insets.bottom + (planner ? 420 : selectedVehicle ? 470 : selection ? 330 : 190) }]}
        onPress={locateMe}
      >
        <Text style={styles.fabText}>➤</Text>
      </Pressable>

      {/* Bottom panel */}
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.handle} />
        {planner && needsLocation && <Text style={styles.planMsg}>Konumun bekleniyor… Konum izni kapalıysa bir durak seç.</Text>}
        {planner && !needsLocation && (
          <JourneyPanel
            journeys={journeys}
            loading={planLoading}
            error={!!plan && plan.key === planKey && plan.error}
            chosen={view.chosen}
            detail={view.detail}
            onChoose={(i) => setPlanView({ key: planKey ?? '', chosen: i, detail: true })}
            onBack={() => setPlanView({ ...view, key: planKey ?? '', detail: false })}
            fromName={endpointName(planner.from)}
            toName={endpointName(planner.to)}
          />
        )}
        {!planner && selection?.type === 'stop' && <StopPanel key={selection.stop.id} stop={selection.stop} />}
        {!planner && selectedVehicle && <VehiclePanel key={selectedVehicle.id} vehicle={selectedVehicle} userLocation={userLocation} />}
        {!planner && (selection === null || (selection.type === 'vehicle' && !selectedVehicle)) && (
          <>
            <Pressable style={styles.whereTo} onPress={openPlanner}>
              <Text style={styles.whereToIcon}>🧭</Text>
              <Text style={styles.whereToText}>Nereye gitmek istiyorsun?</Text>
            </Pressable>
            <View style={styles.legend}>
              <ColorDot color={TRAM_DIRECTION_COLORS.inbound} />
              <Text style={styles.legendText}>Tramvay · {DIRECTION_LABELS.inbound}</Text>
              <ColorDot color={TRAM_DIRECTION_COLORS.outbound} />
              <Text style={styles.legendText}>{DIRECTION_LABELS.outbound}</Text>
            </View>
          </>
        )}
        {!planner && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTERS.map((f) => (
            <Pressable
              key={f.key}
              style={[styles.chip, filter === f.key && styles.chipActive]}
              onPress={() => setFilter(f.key)}
            >
              {f.key !== 'all' && <ModeDot mode={f.key} />}
              <Text style={[styles.chipText, filter === f.key && styles.chipTextActive]}>
                {f.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  top: { position: 'absolute', left: 12, right: 12 },
  walletBtn: {
    position: 'absolute',
    left: 16,
    height: 48,
    borderRadius: 24,
    paddingHorizontal: 18,
    backgroundColor: theme.panel,
    borderWidth: 1,
    borderColor: theme.border,
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
  },
  walletText: { color: theme.text, fontSize: 16, fontWeight: '800' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.panel,
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 48,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
  },
  searchIcon: { color: theme.muted, fontSize: 20, marginRight: 8 },
  searchInput: { flex: 1, color: theme.text, fontSize: 16 },
  results: { backgroundColor: theme.panel, borderRadius: 16, marginTop: 6, paddingVertical: 4 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  resultText: { color: theme.text, fontSize: 15 },
  banner: {
    marginTop: 8,
    backgroundColor: '#5C2323',
    color: 'white',
    padding: 10,
    borderRadius: 12,
    overflow: 'hidden',
    fontSize: 13,
  },
  fab: {
    position: 'absolute',
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabText: { color: theme.text, fontSize: 20, transform: [{ rotate: '-45deg' }] },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.panel,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: theme.border, marginBottom: 10 },
  whereTo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: theme.chip,
    borderRadius: 14,
    height: 50,
    paddingHorizontal: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: theme.border,
  },
  whereToIcon: { fontSize: 20 },
  whereToText: { color: theme.text, fontSize: 16, fontWeight: '700' },
  planMsg: { color: theme.muted, fontSize: 14, marginVertical: 18, textAlign: 'center' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  legendText: { color: theme.muted, fontSize: 12, marginRight: 8 },
  chips: { gap: 8, paddingTop: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.chip,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipActive: { borderColor: theme.accent },
  chipText: { color: theme.muted, fontWeight: '600' },
  chipTextActive: { color: theme.text },
});
