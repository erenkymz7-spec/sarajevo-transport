import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '@/lib/theme';

export const DEMO_RED = '#EB5757';

/** Title row with a close/back button. */
export function ScreenHeader({ title, close = false }: { title: string; close?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: close ? 16 : insets.top + 8 }]}>
      <Pressable hitSlop={12} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
        <Text style={styles.headerBtn}>{close ? '✕' : '‹'}</Text>
      </Pressable>
      <Text style={styles.headerTitle}>{title}</Text>
      <DemoTag />
    </View>
  );
}

export function DemoTag() {
  return (
    <View style={styles.tag}>
      <Text style={styles.tagText}>DEMO</Text>
    </View>
  );
}

/** The line every demo screen carries. */
export function DemoNote({ children }: { children: ReactNode }) {
  return (
    <View style={styles.note}>
      <Text style={styles.noteText}>{children}</Text>
    </View>
  );
}

export function Button({ title, onPress, disabled, busy, kind = 'primary' }: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  kind?: 'primary' | 'secondary' | 'danger';
}) {
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        kind === 'secondary' && styles.buttonSecondary,
        kind === 'danger' && styles.buttonDanger,
        off && { opacity: 0.45 },
        pressed && { opacity: 0.7 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'primary' ? theme.bg : theme.text} />
      ) : (
        <Text style={[styles.buttonText, kind !== 'primary' && { color: kind === 'danger' ? DEMO_RED : theme.text }]}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({ label, style, ...props }: { label: string } & TextInputProps) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={theme.muted} style={[styles.input, style]} {...props} />
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segment}>
      {options.map((o) => (
        <Pressable
          key={o.key}
          style={[styles.segmentItem, value === o.key && styles.segmentActive]}
          onPress={() => onChange(o.key)}
        >
          <Text style={[styles.segmentText, value === o.key && styles.segmentTextActive]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Chips({ values, value, onChange, format }: {
  values: number[];
  value: number | null;
  onChange: (v: number) => void;
  format: (v: number) => string;
}) {
  return (
    <View style={styles.chips}>
      {values.map((v) => (
        <Pressable key={v} style={[styles.chip, value === v && styles.chipActive]} onPress={() => onChange(v)}>
          <Text style={[styles.chipText, value === v && styles.chipTextActive]}>{format(v)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  body: { padding: 16, paddingBottom: 40 },
  section: { color: theme.muted, fontSize: 13, fontWeight: '700', marginTop: 18, marginBottom: 8, textTransform: 'uppercase' },
  card: { backgroundColor: theme.panel, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.border },
  text: { color: theme.text, fontSize: 15 },
  muted: { color: theme.muted, fontSize: 13 },
  error: { color: DEMO_RED, fontSize: 14, marginBottom: 10 },
  success: { color: '#6FCF97', fontSize: 14, marginBottom: 10 },
});

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 10 },
  headerBtn: { color: theme.text, fontSize: 28, width: 28, fontWeight: '300' },
  headerTitle: { flex: 1, color: theme.text, fontSize: 20, fontWeight: '800' },
  tag: { backgroundColor: DEMO_RED, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  tagText: { color: 'white', fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  note: { borderWidth: 1, borderColor: DEMO_RED, borderRadius: 12, padding: 10, marginBottom: 14, backgroundColor: 'rgba(235,87,87,0.08)' },
  noteText: { color: '#F5B7B7', fontSize: 12, lineHeight: 17 },
  button: { backgroundColor: theme.accent, borderRadius: 14, height: 52, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  buttonSecondary: { backgroundColor: theme.chip, borderWidth: 1, borderColor: theme.border },
  buttonDanger: { backgroundColor: 'transparent', borderWidth: 1, borderColor: DEMO_RED },
  buttonText: { color: theme.bg, fontSize: 16, fontWeight: '800' },
  label: { color: theme.muted, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: theme.chip,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    fontSize: 17,
    paddingHorizontal: 14,
    height: 50,
  },
  segment: { flexDirection: 'row', backgroundColor: theme.chip, borderRadius: 12, padding: 4, marginBottom: 16 },
  segmentItem: { flex: 1, height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: theme.panel },
  segmentText: { color: theme.muted, fontSize: 14, fontWeight: '700' },
  segmentTextActive: { color: theme.text },
  chips: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  chip: { flex: 1, height: 44, borderRadius: 12, backgroundColor: theme.chip, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border },
  chipActive: { borderColor: theme.accent, backgroundColor: 'rgba(242,201,76,0.12)' },
  chipText: { color: theme.text, fontSize: 15, fontWeight: '700' },
  chipTextActive: { color: theme.accent },
});
