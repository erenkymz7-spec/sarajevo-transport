import { StyleSheet, Text, View } from 'react-native';
import type { Mode } from '@/lib/api';
import { MODE_COLORS } from '@/lib/format';

export function LineBadge({ line, mode, large, color }: { line: string; mode: Mode; large?: boolean; color?: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color ?? MODE_COLORS[mode] }, large && styles.large]}>
      <Text style={[styles.text, large && styles.largeText]}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, minWidth: 28, alignItems: 'center' },
  large: { minWidth: 44, paddingVertical: 6, borderRadius: 8 },
  text: { color: 'white', fontWeight: '700', fontSize: 12 },
  largeText: { fontSize: 18 },
});
