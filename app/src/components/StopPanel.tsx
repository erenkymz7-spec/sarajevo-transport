import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, type Arrivals, type NetworkStop } from '@/lib/api';
import { MODE_LABELS, formatEta, formatStopsAway } from '@/lib/format';
import { LineBadge } from './LineBadge';
import { ModeDot } from './MapMarkers';
import { theme } from '@/lib/theme';

/**
 * Arrivals at one stop, refreshed every 10 seconds: vehicles already on their
 * way, then later departures. Everything is estimated from the timetable.
 */
export function StopPanel({ stop }: { stop: NetworkStop }) {
  const [data, setData] = useState<Arrivals | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .arrivals(stop.id)
        .then((d) => alive && (setData(d), setError(false)))
        .catch(() => alive && setError(true));
    load();
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [stop.id]);

  const onTheWay = new Set(data?.approaching.map((a) => a.tripId));
  const scheduled = (data?.scheduled ?? []).filter((s) => !onTheWay.has(s.tripId)).slice(0, 6);

  return (
    <View>
      <View style={styles.header}>
        <ModeDot mode={stop.kind} />
        <Text style={styles.title} numberOfLines={1}>
          {stop.name}
        </Text>
      </View>
      <Text style={styles.subtitle}>
        {MODE_LABELS[stop.kind]} durağı
        {data?.stop.toward.length ? ` · Yön: ${data.stop.toward.join(', ')}` : ''}
      </Text>

      {!data && !error && <ActivityIndicator color="white" style={{ marginVertical: 20 }} />}
      {error && <Text style={styles.note}>Sunucuya ulaşılamadı.</Text>}

      {data && (
        <ScrollView style={{ maxHeight: 300 }}>
          {data.approaching.length === 0 && scheduled.length === 0 && (
            <Text style={styles.note}>Önümüzdeki 90 dakikada bu duraktan sefer yok.</Text>
          )}
          {data.approaching.slice(0, 8).map((a) => (
            <View key={`${a.tripId}-${a.routeId}`} style={styles.row}>
              <LineBadge line={a.line} mode={a.mode} large />
              <View style={styles.middle}>
                <Text style={styles.headsign} numberOfLines={1}>
                  {a.headsign}
                </Text>
                <Text style={styles.stopsAway}>{formatStopsAway(a.stopsAway)}</Text>
              </View>
              <View style={styles.right}>
                <Text style={styles.eta}>{formatEta(a.etaSeconds)}</Text>
                <Text style={styles.onWayTag}>yolda{a.time ? ` · ${a.time}` : ''}</Text>
              </View>
            </View>
          ))}
          {scheduled.map((s) => (
            <View key={s.tripId} style={styles.row}>
              <LineBadge line={s.line} mode={s.mode} large />
              <View style={styles.middle}>
                <Text style={styles.headsign} numberOfLines={1}>
                  {s.headsign}
                </Text>
                <Text style={styles.sub}>Tarifeye göre</Text>
              </View>
              <Text style={[styles.eta, styles.scheduled]}>{s.time}</Text>
            </View>
          ))}
          <Text style={styles.footnote}>Saatler tarifeye göre tahmindir; gecikmeleri göstermez.</Text>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: theme.text, fontSize: 20, fontWeight: '800', flex: 1 },
  subtitle: { color: theme.muted, fontSize: 13, marginTop: 2, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  middle: { flex: 1 },
  right: { alignItems: 'flex-end' },
  headsign: { color: theme.text, fontSize: 15, fontWeight: '600' },
  stopsAway: { color: theme.accent, fontSize: 14, fontWeight: '700', marginTop: 2 },
  sub: { color: theme.muted, fontSize: 13, marginTop: 2 },
  eta: { color: theme.text, fontSize: 18, fontWeight: '800' },
  scheduled: { color: theme.muted, fontWeight: '600' },
  onWayTag: { color: theme.muted, fontSize: 11, marginTop: 2 },
  footnote: { color: theme.muted, fontSize: 11, paddingTop: 8 },
  note: { color: theme.muted, paddingVertical: 12 },
});
