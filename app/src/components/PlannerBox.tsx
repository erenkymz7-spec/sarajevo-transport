import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, type Place } from '@/lib/api';
import { theme } from '@/lib/theme';
import { LineBadge } from './LineBadge';

/** One end of a journey: where you are now, or a place. */
export type Endpoint = { kind: 'me' } | { kind: 'place'; place: Place };

export const endpointName = (e: Endpoint | null) => (!e ? '' : e.kind === 'me' ? 'Konumum' : e.place.name);

type Field = 'from' | 'to';

/**
 * "Nereden → Nereye": two fields with place suggestions (and "Konumum"),
 * a swap button and a close button.
 */
export function PlannerBox({ from, to, onChange, onClose, initialField }: {
  from: Endpoint | null;
  to: Endpoint | null;
  onChange: (from: Endpoint | null, to: Endpoint | null) => void;
  onClose: () => void;
  initialField: Field | null;
}) {
  const [field, setField] = useState<Field | null>(initialField);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ q: string; places: Place[] }>({ q: '', places: [] });
  const fromInput = useRef<ComponentRef<typeof TextInput>>(null);
  const toInput = useRef<ComponentRef<typeof TextInput>>(null);
  const inputs = { from: fromInput, to: toInput };

  // Suggestions for what is typed, a moment after typing stops.
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let alive = true;
    const t = setTimeout(() => {
      api
        .places(q)
        .then((r) => alive && setFound({ q, places: r.places }))
        .catch(() => {});
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);
  const places = q.length >= 2 && found.q === q ? found.places : [];

  const pick = (e: Endpoint) => {
    const next = field === 'from' ? { from: e, to } : { from, to: e };
    onChange(next.from, next.to);
    setQuery('');
    // Fill the other field next if it is still empty.
    const other: Field = field === 'from' ? 'to' : 'from';
    if (!next[other]) {
      setField(other);
      inputs[other].current?.focus();
    } else {
      setField(null);
      Keyboard.dismiss();
    }
  };

  const edit = (f: Field) => {
    setField(f);
    setQuery('');
  };

  const row = (f: Field, label: string, value: Endpoint | null, dot: object) => (
    <View style={styles.row}>
      <View style={[styles.dot, dot]} />
      <TextInput
        ref={inputs[f]}
        style={styles.input}
        placeholder={label}
        placeholderTextColor={theme.muted}
        value={field === f ? query : endpointName(value)}
        onFocus={() => edit(f)}
        onChangeText={setQuery}
        autoFocus={initialField === f}
        autoCorrect={false}
        selectTextOnFocus
        returnKeyType="search"
      />
    </View>
  );

  return (
    <View>
      <View style={styles.box}>
        <View style={styles.side}>
          <Pressable hitSlop={8} onPress={onClose} style={styles.sideBtn}>
            <Text style={styles.sideText}>‹</Text>
          </Pressable>
          <Pressable
            hitSlop={8}
            onPress={() => {
              onChange(to, from);
              setField(null);
              Keyboard.dismiss();
            }}
            style={styles.sideBtn}
          >
            <Text style={styles.swapText}>⇅</Text>
          </Pressable>
        </View>
        <View style={{ flex: 1 }}>
          {row('from', 'Nereden?', from, styles.dotFrom)}
          <View style={styles.divider} />
          {row('to', 'Nereye?', to, styles.dotTo)}
        </View>
      </View>

      {field && (
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {q.length < 2 && (
            <Pressable style={styles.item} onPress={() => pick({ kind: 'me' })}>
              <Text style={styles.itemIcon}>📍</Text>
              <Text style={styles.itemName}>Konumum</Text>
            </Pressable>
          )}
          {q.length < 2 && <Text style={styles.hint}>Durak ya da yer yaz: Ilıca, Başçarşı, havalimanı…</Text>}
          {places.map((p) => (
            <Pressable key={p.id} style={styles.item} onPress={() => pick({ kind: 'place', place: p })}>
              <Text style={styles.itemIcon}>🚏</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName} numberOfLines={1}>{p.name}</Text>
                <View style={styles.badges}>
                  {p.lines.slice(0, 7).map((l) => (
                    <LineBadge key={`${l.mode}${l.line}`} line={l.line} mode={l.mode} />
                  ))}
                  {p.lines.length > 7 && <Text style={styles.more}>+{p.lines.length - 7}</Text>}
                </View>
              </View>
            </Pressable>
          ))}
          {q.length >= 2 && found.q === q && places.length === 0 && <Text style={styles.hint}>Sonuç yok.</Text>}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    backgroundColor: theme.panel,
    borderRadius: 18,
    paddingLeft: 4,
    paddingRight: 14,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', height: 46 },
  dot: { width: 12, height: 12, borderRadius: 6, marginRight: 12 },
  dotFrom: { borderWidth: 3, borderColor: theme.text },
  dotTo: { backgroundColor: theme.accent },
  input: { flex: 1, color: theme.text, fontSize: 16, height: 46 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginLeft: 24 },
  side: { justifyContent: 'space-around', paddingVertical: 4, marginRight: 6 },
  sideBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  sideText: { color: theme.text, fontSize: 30, fontWeight: '300', marginTop: -4 },
  swapText: { color: theme.text, fontSize: 20 },
  list: { backgroundColor: theme.panel, borderRadius: 16, marginTop: 6, maxHeight: 340 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  itemIcon: { fontSize: 18 },
  itemName: { color: theme.text, fontSize: 15, fontWeight: '700' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  more: { color: theme.muted, fontSize: 12, alignSelf: 'center' },
  hint: { color: theme.muted, fontSize: 13, paddingHorizontal: 14, paddingVertical: 10 },
});
