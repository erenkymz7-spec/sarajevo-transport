import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, type UpcomingStop, type Vehicle, type VehicleDetail } from '@/lib/api';
import { DIRECTION_LABELS, MODE_LABELS, formatEta, formatStopsShort, vehicleColor } from '@/lib/format';
import { theme } from '@/lib/theme';
import { LineBadge } from './LineBadge';

type LatLon = { lat: number; lon: number } | null;

// The stop nearest you counts only if you are this close to it.
const NEAR_STOP_M = 1500;

function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dx = (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  const dy = (b.lat - a.lat) * 110_540;
  return Math.hypot(dx, dy);
}

/** Index of the stop ahead nearest the user, worked out on the phone (the location is never sent). */
function nearestStop(stops: UpcomingStop[], user: LatLon): number | null {
  if (!user) return null;
  let best: number | null = null;
  let bestD = NEAR_STOP_M;
  stops.forEach((s, i) => {
    const d = metres(user, s);
    if (d < bestD) [bestD, best] = [d, i];
  });
  return best;
}

/**
 * A tapped vehicle: where it is going, how many stops and minutes until it
 * reaches the stop nearest you, and every stop ahead of it. Times are
 * estimated from the timetable.
 */
export function VehiclePanel({ vehicle, userLocation }: { vehicle: Vehicle; userLocation: LatLon }) {
  const [detail, setDetail] = useState<VehicleDetail | null>(null);
  const [error, setError] = useState(false);
  const color = vehicleColor(vehicle.mode, vehicle.direction);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .vehicle(vehicle.id)
        .then((d) => alive && (setDetail(d), setError(false)))
        .catch(() => alive && setError(true));
    load();
    const t = setInterval(load, 5_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [vehicle.id]);

  const stops = detail?.stops ?? [];
  const nearestIndex = nearestStop(stops, userLocation);
  const nearest = nearestIndex != null ? stops[nearestIndex] : null;
  const focus = nearest ?? stops.find((s) => s.stopsAway > 0) ?? stops[0] ?? null;

  return (
    <View>
      <View style={styles.header}>
        {vehicle.line ? <LineBadge line={vehicle.line} mode={vehicle.mode} color={color} large /> : null}
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={2}>
            {vehicle.headsign ?? MODE_LABELS[vehicle.mode]}
          </Text>
          <Text style={styles.sub}>
            {MODE_LABELS[vehicle.mode]}
            {vehicle.direction ? <Text style={{ color }}> · {DIRECTION_LABELS[vehicle.direction]}</Text> : null}
          </Text>
        </View>
        <Pressable
          style={styles.ticket}
          hitSlop={6}
          onPress={() => router.push({ pathname: '/buy', params: { line: vehicle.line ?? '', mode: vehicle.mode } })}
        >
          <Text style={styles.ticketText}>🎫 Bilet</Text>
        </Pressable>
      </View>

      {!detail && !error && <ActivityIndicator color="white" style={{ marginVertical: 16 }} />}
      {error && !detail && <Text style={styles.sub}>Sunucuya ulaşılamadı.</Text>}

      {focus && (
        <View style={[styles.card, { borderColor: color }]}>
          <Text style={styles.cardLabel}>{nearest ? 'Sana en yakın durağa' : 'Sonraki durağa'}</Text>
          <Text style={styles.cardStop} numberOfLines={1}>
            {focus.name}
          </Text>
          <View style={styles.cardRow}>
            <Big value={focus.stopsAway === 0 ? 'Durakta' : String(focus.stopsAway)} unit={focus.stopsAway === 0 ? '' : 'durak'} />
            <Big value={formatEta(focus.etaSeconds).replace(' dk', '')} unit={focus.etaSeconds >= 45 ? 'dk' : ''} />
            <Big value={focus.time} unit="varış" />
          </View>
        </View>
      )}

      <Text style={styles.note}>Konum ve saatler tarifeye göre tahmindir.</Text>

      {stops.length > 0 && (
        <ScrollView style={styles.list} nestedScrollEnabled>
          {stops.map((s, i) => (
            <StopRow
              key={`${s.id}-${i}`}
              stop={s}
              color={color}
              first={i === 0}
              last={i === stops.length - 1}
              highlight={i === nearestIndex}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function Big({ value, unit }: { value: string; unit: string }) {
  return (
    <View style={styles.big}>
      <Text style={styles.bigValue}>{value}</Text>
      {unit ? <Text style={styles.bigUnit}>{unit}</Text> : null}
    </View>
  );
}

/** One stop on the timeline: a dot on the vehicle's line, name, stops and minutes. */
function StopRow({ stop, color, first, last, highlight }: {
  stop: UpcomingStop; color: string; first: boolean; last: boolean; highlight: boolean;
}) {
  return (
    <View style={[styles.row, highlight && styles.rowHighlight]}>
      <View style={styles.rail}>
        <View style={[styles.railLine, { backgroundColor: color }, first && { top: 14 }, last && { bottom: 14 }]} />
        <View style={[styles.railDot, { borderColor: color }, highlight && { backgroundColor: color }]} />
      </View>
      <Text style={[styles.rowName, highlight && styles.rowNameHighlight]} numberOfLines={1}>
        {stop.name}
        {highlight ? '  · sen' : ''}
      </Text>
      <Text style={styles.rowStops}>{formatStopsShort(stop.stopsAway)}</Text>
      <Text style={styles.rowEta}>{formatEta(stop.etaSeconds)}</Text>
      <Text style={styles.rowTime}>{stop.time}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  title: { color: theme.text, fontSize: 18, fontWeight: '800' },
  ticket: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 12, height: 38, justifyContent: 'center' },
  ticketText: { color: theme.bg, fontSize: 14, fontWeight: '800' },
  sub: { color: theme.muted, fontSize: 13, marginTop: 2 },
  card: { borderWidth: 1.5, borderRadius: 14, padding: 12, backgroundColor: theme.chip, marginBottom: 8 },
  cardLabel: { color: theme.muted, fontSize: 12, fontWeight: '600' },
  cardStop: { color: theme.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  cardRow: { flexDirection: 'row', marginTop: 8 },
  big: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  bigValue: { color: theme.accent, fontSize: 24, fontWeight: '800' },
  bigUnit: { color: theme.muted, fontSize: 13, fontWeight: '600' },
  note: { color: theme.muted, fontSize: 11, marginBottom: 6 },
  list: { maxHeight: 190 },
  row: { flexDirection: 'row', alignItems: 'center', height: 30, paddingRight: 4, borderRadius: 8 },
  rowHighlight: { backgroundColor: theme.chip },
  rail: { width: 24, height: 30, alignItems: 'center', justifyContent: 'center' },
  railLine: { position: 'absolute', width: 3, top: 0, bottom: 0, opacity: 0.6 },
  railDot: { width: 11, height: 11, borderRadius: 6, borderWidth: 2.5, backgroundColor: theme.panel },
  rowName: { flex: 1, color: theme.text, fontSize: 14 },
  rowNameHighlight: { fontWeight: '800', color: theme.accent },
  rowStops: { color: theme.muted, fontSize: 12, width: 52, textAlign: 'right' },
  rowEta: { color: theme.text, fontSize: 14, fontWeight: '700', width: 58, textAlign: 'right' },
  rowTime: { color: theme.muted, fontSize: 12, width: 42, textAlign: 'right' },
});
