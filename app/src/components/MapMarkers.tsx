import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { Marker } from 'react-native-maps';
import type { Mode, Vehicle } from '@/lib/api';
import { MODE_COLORS, vehicleColor } from '@/lib/format';
import { TRACK_SIDE_M, alongRoute, distanceM, offsetLine, offsetPoint } from '@/lib/geometry';
import { theme } from '@/lib/theme';

type LatLng = { latitude: number; longitude: number };

// Positions change every few seconds. Each change is played over the
// time since the previous one, so vehicles glide continuously instead of
// jumping. The position is stepped from JS a few times a second: the native
// marker animation drifts off the track while the map is zoomed and drops
// updates that arrive mid-animation.
const TICK_MS = 125;
const MIN_MOVE_MS = 2000;
const MAX_MOVE_MS = 12000;
// Bigger jumps are data glitches or a vehicle reappearing: move quickly.
const TELEPORT_M = 1500;
const CENTER_ANCHOR = { x: 0.5, y: 0.5 };
const LABEL_OFFSET = { x: 0, y: 17 };

/**
 * One shared clock for every moving vehicle: all of them step in the same
 * tick, so React draws them in one pass instead of one pass per vehicle.
 */
const tickers = new Set<() => void>();
let clock: ReturnType<typeof setInterval> | null = null;
function onTick(fn: () => void): () => void {
  tickers.add(fn);
  if (!clock) clock = setInterval(() => tickers.forEach((f) => f()), TICK_MS);
  return () => {
    tickers.delete(fn);
    if (!tickers.size && clock) {
      clearInterval(clock);
      clock = null;
    }
  };
}

/** Where each vehicle is drawn right now (it trails its latest position while gliding). */
export const shownPositions = new Map<string, LatLng>();

/** Where a vehicle belongs on the map: on its direction's side of its line, if matched. */
function targetOf(v: Vehicle): LatLng {
  if (!v.track) return { latitude: v.lat, longitude: v.lon };
  return offsetPoint({ latitude: v.track.lat, longitude: v.track.lon }, v.track.bearing, TRACK_SIDE_M);
}

/** Top-down vehicle drawn with views; it points up (north) at 0°. */
function VehicleShape({ mode, color }: { mode: Mode; color: string }) {
  const length = mode === 'tram' ? 34 : 24;
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={[styles.body, { height: length, backgroundColor: color }]}>
        <View style={styles.windshield} />
        {mode === 'tram' && (
          <>
            <View style={[styles.joint, { top: length / 3 }]} />
            <View style={[styles.joint, { top: (2 * length) / 3 }]} />
            <View style={styles.pantograph} />
          </>
        )}
      </View>
      {mode === 'trolleybus' && (
        <View style={styles.poles}>
          <View style={styles.pole} />
          <View style={styles.pole} />
        </View>
      )}
    </View>
  );
}

/**
 * A vehicle: a small tram / trolleybus / bus seen from above, turned
 * towards where it is heading, gliding between positions.
 */
export const VehicleMarker = memo(function VehicleMarker({
  vehicle,
  selected,
  onPress,
}: {
  vehicle: Vehicle;
  selected: boolean;
  onPress: (v: Vehicle) => void;
}) {
  // Matched vehicles sit on their own direction's line and follow it
  // round curves; others are drawn at their raw position.
  const [pos, setPos] = useState<LatLng>(() => targetOf(vehicle));
  const [heading, setHeading] = useState<number | null>(vehicle.track?.bearing ?? vehicle.bearing);
  const shown = useRef(pos);
  const shownHeading = useRef(heading);
  // When the position last changed (0 = never: the first move is quick).
  const lastChange = useRef(0);
  useEffect(() => {
    shownPositions.set(vehicle.id, shown.current);
    return () => void shownPositions.delete(vehicle.id);
  }, [vehicle.id]);

  const turnTo = (bearing: number | null) => {
    if (bearing == null) return;
    const prev = shownHeading.current;
    if (prev != null && Math.abs(((((bearing - prev) % 360) + 540) % 360) - 180) < 3) return;
    shownHeading.current = bearing;
    setHeading(bearing);
  };

  useEffect(() => {
    const to = targetOf(vehicle);
    const from = shown.current;
    const show = (p: LatLng) => {
      shown.current = p;
      shownPositions.set(vehicle.id, p);
      setPos(p);
    };
    if (from.latitude === to.latitude && from.longitude === to.longitude) return;
    const now = Date.now();
    const since = lastChange.current ? now - lastChange.current : MIN_MOVE_MS;
    const duration = Math.min(MAX_MOVE_MS, Math.max(MIN_MOVE_MS, since));
    lastChange.current = now;

    // The way to go: along the track since the last update, else straight.
    const path = vehicle.track?.path;
    const along =
      path && path.length >= 2
        ? offsetLine(path.map(([latitude, longitude]) => ({ latitude, longitude })), TRACK_SIDE_M)
        : [to];
    const route = [from, ...along];
    const cum = [0];
    for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + distanceM(route[i - 1], route[i]));
    const total = cum[cum.length - 1];
    if (total > TELEPORT_M) {
      show(to);
      turnTo(vehicle.track?.bearing ?? vehicle.bearing);
      return;
    }
    const stop = onTick(() => {
      const t = Math.min(1, (Date.now() - now) / duration);
      const { p, bearing } = alongRoute(route, cum, t * total);
      show(p);
      if (total > 1) turnTo(bearing);
      if (t >= 1) stop();
    });
    // A newer position takes over from wherever the vehicle is shown now.
    return stop;
    // Runs when the position changes, not on every new vehicle object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id, vehicle.lat, vehicle.lon, vehicle.track?.lat, vehicle.track?.lon]);

  // Turn smoothly, the short way round.
  const angle = useRef(heading ?? 0);
  const [rotation] = useState(() => new Animated.Value(heading ?? 0));
  useEffect(() => {
    if (heading == null) return;
    const diff = ((((heading - angle.current) % 360) + 540) % 360) - 180;
    angle.current += diff;
    Animated.timing(rotation, {
      toValue: angle.current,
      duration: 400,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [heading, rotation]);

  // A soft pulse around the selected vehicle.
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!selected) return;
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [selected, pulse]);

  const color = vehicleColor(vehicle.mode, vehicle.direction);
  const spin = useMemo(
    () => rotation.interpolate({ inputRange: [-3600, 3600], outputRange: ['-3600deg', '3600deg'] }),
    [rotation],
  );
  const press = useCallback(() => onPress(vehicle), [onPress, vehicle]);

  // The drawing only changes with these; while gliding, only the position does.
  const body = useMemo(
    () => (
      <View style={styles.vehicleWrap}>
        {selected && (
          <Animated.View
            style={[
              styles.halo,
              {
                borderColor: color,
                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0] }),
                transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.4] }) }],
              },
            ]}
          />
        )}
        <Animated.View style={[styles.rotor, { transform: [{ rotate: spin }, { scale: selected ? 1.2 : 1 }] }]}>
          <VehicleShape mode={vehicle.mode} color={color} />
        </Animated.View>
        {vehicle.line && (
          <View style={[styles.tag, { borderColor: color }]}>
            <Text style={styles.tagText} numberOfLines={1}>
              {vehicle.line}
            </Text>
          </View>
        )}
      </View>
    ),
    [selected, color, vehicle.mode, vehicle.line, spin, pulse],
  );

  return (
    <Marker coordinate={pos} anchor={CENTER_ANCHOR} onPress={press} zIndex={selected ? 1000 : 100}>
      {body}
    </Marker>
  );
},
(a, b) =>
  a.selected === b.selected &&
  a.onPress === b.onPress &&
  a.vehicle.lat === b.vehicle.lat &&
  a.vehicle.lon === b.vehicle.lon &&
  a.vehicle.bearing === b.vehicle.bearing &&
  a.vehicle.track?.lat === b.vehicle.track?.lat &&
  a.vehicle.track?.lon === b.vehicle.track?.lon &&
  a.vehicle.line === b.vehicle.line &&
  a.vehicle.mode === b.vehicle.mode &&
  a.vehicle.direction === b.vehicle.direction);

/**
 * A stop's name, under its dot. Only text: taps are handled by the map.
 * centerOffset (points) puts the label below the coordinate.
 */
export const StopLabel = memo(function StopLabel({ name, latitude, longitude }: { name: string } & LatLng) {
  return (
    <Marker coordinate={{ latitude, longitude }} centerOffset={LABEL_OFFSET} zIndex={5}>
      <Text style={styles.stopName} numberOfLines={1}>
        {name}
      </Text>
    </Marker>
  );
});

export function ModeDot({ mode }: { mode: Mode }) {
  return <View style={[styles.dot, { backgroundColor: MODE_COLORS[mode] }]} />;
}

export function ColorDot({ color }: { color: string }) {
  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

const styles = StyleSheet.create({
  vehicleWrap: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  rotor: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 52, height: 52, borderRadius: 26, borderWidth: 3 },
  body: {
    width: 13,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: 'white',
    overflow: 'hidden',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  windshield: { width: '100%', height: 5, backgroundColor: 'rgba(10,15,21,0.75)' },
  joint: { position: 'absolute', left: 0, right: 0, height: 1.5, backgroundColor: 'rgba(10,15,21,0.55)' },
  pantograph: { position: 'absolute', top: 14, width: 5, height: 5, borderRadius: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.85)' },
  poles: { flexDirection: 'row', gap: 3, marginTop: -6 },
  pole: { width: 1.5, height: 12, backgroundColor: '#E8EDF2', borderRadius: 1 },
  tag: {
    position: 'absolute',
    right: 0,
    bottom: 2,
    minWidth: 18,
    paddingHorizontal: 3,
    height: 15,
    borderRadius: 5,
    borderWidth: 1.5,
    backgroundColor: theme.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagText: { color: 'white', fontSize: 9, fontWeight: '800' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  stopName: {
    maxWidth: 140,
    color: 'white',
    fontSize: 11,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.95)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 0 },
  },
});
