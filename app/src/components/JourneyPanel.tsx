import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Journey, RideLeg, WalkLeg } from '@/lib/api';
import { MODE_LABELS, vehicleColor } from '@/lib/format';
import { theme } from '@/lib/theme';
import { LineBadge } from './LineBadge';

const transfers = (j: Journey) =>
  j.rides === 0 ? 'Sadece yürüyüş' : j.rides === 1 ? 'Aktarmasız' : `${j.rides - 1} aktarma`;

/** Where a leg's end is called: a stop name, or the chosen start/end. */
const pointName = (name: string | null, fallback: string) => name ?? fallback;

/**
 * Journey options (earliest arrival first), or the steps of the chosen one.
 * Times come from the timetable.
 */
export function JourneyPanel({ journeys, loading, error, chosen, detail, onChoose, onBack, fromName, toName }: {
  journeys: Journey[] | null;
  loading: boolean;
  error: boolean;
  chosen: number;
  detail: boolean;
  onChoose: (i: number) => void;
  onBack: () => void;
  fromName: string;
  toName: string;
}) {
  if (loading) return <ActivityIndicator color="white" style={{ marginVertical: 24 }} />;
  if (error) return <Text style={styles.empty}>Rota hesaplanamadı. Sunucuya ulaşılamıyor olabilir.</Text>;
  if (!journeys) return <Text style={styles.empty}>Nereden ve nereye gideceğini seç.</Text>;
  if (journeys.length === 0) {
    return <Text style={styles.empty}>Önümüzdeki saatlerde bu iki yer arasında sefer bulunamadı.</Text>;
  }

  const j = journeys[Math.min(chosen, journeys.length - 1)];
  if (detail) {
    return (
      <View>
        <View style={styles.detailHead}>
          <Pressable hitSlop={10} onPress={onBack}>
            <Text style={styles.back}>‹ Seçenekler</Text>
          </Pressable>
          <Text style={styles.headTime}>
            {j.departure} → {j.arrival} · {j.durationMin} dk
          </Text>
        </View>
        <ScrollView style={styles.steps} nestedScrollEnabled>
          {j.legs.map((l, i) =>
            l.type === 'walk' ? (
              <WalkStep key={i} leg={l} toName={pointName(l.to.name, toName)} />
            ) : (
              <RideStep key={i} leg={l} />
            ),
          )}
          <View style={styles.step}>
            <View style={styles.rail}>
              <View style={[styles.endDot, { backgroundColor: theme.accent }]} />
            </View>
            <Text style={styles.stepTitle}>
              {j.arrival} · {toName}
            </Text>
          </View>
        </ScrollView>
        <Text style={styles.note}>Saatler tarifeye göre tahmindir; gecikmeleri göstermez.</Text>
      </View>
    );
  }

  return (
    <View>
      <Text style={styles.title} numberOfLines={1}>
        {fromName} → {toName}
      </Text>
      <ScrollView style={styles.options} nestedScrollEnabled>
        {journeys.map((x, i) => {
          const firstRide = x.legs.find((l): l is RideLeg => l.type === 'ride');
          return (
            <Pressable key={i} style={[styles.option, i === chosen && styles.optionChosen]} onPress={() => onChoose(i)}>
              <View style={styles.optionTop}>
                <Text style={styles.optionTime}>
                  {x.departure} → {x.arrival}
                </Text>
                <Text style={styles.optionDur}>{x.durationMin} dk</Text>
              </View>
              <View style={styles.chain}>
                {x.legs.map((l, k) => (
                  <View key={k} style={styles.chainItem}>
                    {k > 0 && <Text style={styles.chainArrow}>›</Text>}
                    {l.type === 'walk' ? (
                      <Text style={styles.walkChip}>🚶{l.minutes}</Text>
                    ) : (
                      <LineBadge line={l.line} mode={l.mode} color={vehicleColor(l.mode, l.direction)} />
                    )}
                  </View>
                ))}
              </View>
              <Text style={styles.optionSub}>
                {transfers(x)}
                {firstRide ? ` · ${firstRide.departure}'de ${firstRide.from.name}` : ''}
                {x.walkM > 0 ? ` · ${x.walkM} m yürüyüş` : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function WalkStep({ leg, toName }: { leg: WalkLeg; toName: string }) {
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        <View style={styles.walkRail} />
        <Text style={styles.walkIcon}>🚶</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.stepTitle}>
          Yürü {leg.minutes} dk <Text style={styles.stepSub}>({leg.distanceM} m)</Text>
        </Text>
        <Text style={styles.stepSub}>→ {toName}</Text>
      </View>
    </View>
  );
}

function RideStep({ leg }: { leg: RideLeg }) {
  const color = vehicleColor(leg.mode, leg.direction);
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        <View style={[styles.rideRail, { backgroundColor: color }]} />
        <View style={[styles.stopDot, { borderColor: color, top: 6 }]} />
        <View style={[styles.stopDot, { borderColor: color, bottom: 6 }]} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.stepTitle}>
          {leg.departure} · {leg.from.name}
        </Text>
        <View style={styles.rideLine}>
          <LineBadge line={leg.line} mode={leg.mode} color={color} />
          <Text style={styles.stepSub} numberOfLines={1}>
            {MODE_LABELS[leg.mode]} · {leg.headsign}
          </Text>
        </View>
        <Text style={styles.stepSub}>
          {leg.stops} durak · {leg.minutes} dk
        </Text>
        <Text style={styles.stepTitle}>
          {leg.arrival} · {leg.to.name} <Text style={styles.stepSub}>(in)</Text>
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { color: theme.muted, fontSize: 14, marginVertical: 18, textAlign: 'center' },
  title: { color: theme.text, fontSize: 16, fontWeight: '800', marginBottom: 8 },
  options: { maxHeight: 300 },
  option: { backgroundColor: theme.chip, borderRadius: 14, padding: 12, marginBottom: 8, borderWidth: 1.5, borderColor: 'transparent' },
  optionChosen: { borderColor: theme.accent },
  optionTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  optionTime: { color: theme.text, fontSize: 18, fontWeight: '800' },
  optionDur: { color: theme.accent, fontSize: 16, fontWeight: '800' },
  chain: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginVertical: 6 },
  chainItem: { flexDirection: 'row', alignItems: 'center' },
  chainArrow: { color: theme.muted, fontSize: 16, marginHorizontal: 5 },
  walkChip: { color: theme.muted, fontSize: 13, fontWeight: '700' },
  optionSub: { color: theme.muted, fontSize: 12 },
  detailHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  back: { color: theme.accent, fontSize: 15, fontWeight: '700' },
  headTime: { color: theme.text, fontSize: 15, fontWeight: '800' },
  steps: { maxHeight: 300 },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 6 },
  rail: { width: 24, alignItems: 'center' },
  walkRail: { position: 'absolute', top: 0, bottom: 0, width: 0, borderLeftWidth: 2, borderColor: theme.muted, borderStyle: 'dashed' },
  walkIcon: { fontSize: 14, backgroundColor: theme.panel, marginTop: 4 },
  rideRail: { position: 'absolute', top: 10, bottom: 10, width: 4, borderRadius: 2 },
  stopDot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 3, backgroundColor: theme.panel },
  endDot: { width: 12, height: 12, borderRadius: 6, marginTop: 3 },
  stepTitle: { color: theme.text, fontSize: 15, fontWeight: '700' },
  stepSub: { color: theme.muted, fontSize: 13, fontWeight: '400', flexShrink: 1 },
  rideLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  note: { color: theme.muted, fontSize: 11, marginTop: 6 },
});
