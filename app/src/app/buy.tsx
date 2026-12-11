import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, DemoNote, Field, ScreenHeader, ui } from '@/components/WalletUI';
import type { Mode } from '@/lib/api';
import { MODE_LABELS } from '@/lib/format';
import { theme } from '@/lib/theme';
import { SINGLE_FARE, TICKET_VALID_MIN, buyTicket, formatKM, useWallet, validCard } from '@/lib/wallet';

const MODES: Mode[] = ['tram', 'trolleybus', 'bus'];

/**
 * Buy a single-ride ticket for the vehicle you are on: the number painted
 * inside it (e.g. 713). Opened from the map with the line already filled in.
 */
export default function BuyScreen() {
  const params = useLocalSearchParams<{ line?: string; mode?: string }>();
  const wallet = useWallet();
  const card = validCard(wallet);
  const [vehicleNo, setVehicleNo] = useState('');
  const [line, setLine] = useState(params.line ?? '');
  const [error, setError] = useState<string | null>(null);
  const mode = MODES.includes(params.mode as Mode) ? (params.mode as Mode) : null;
  const short = wallet.balance < SINGLE_FARE;

  const buy = () => {
    if (!/^\d{1,4}$/.test(vehicleNo)) return setError('Araç numarasını yaz (ör. 713).');
    const r = buyTicket({ vehicleNo, line: line.trim() || null, mode });
    if (r.error || !r.ticket) return setError(r.error ?? 'Bilet alınamadı.');
    router.replace({ pathname: '/pass', params: { ticket: r.ticket.id } });
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior="padding">
      <ScreenHeader title="Bilet al" close />
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        <DemoNote>Bu bilet demodur ve yolculukta geçerli değildir.</DemoNote>

        {card && (
          <View style={[ui.card, { marginBottom: 16, borderColor: '#6FCF97' }]}>
            <Text style={[ui.text, { fontWeight: '800' }]}>Bilete ihtiyacın yok</Text>
            <Text style={[ui.muted, { marginVertical: 6 }]}>
              Geçerli bir ücretsiz yolculuk kartın var. Kontrolde kartını göstermen yeterli.
            </Text>
            <Button title="Kartımı göster" kind="secondary" onPress={() => router.replace({ pathname: '/pass', params: { card: card.id } })} />
          </View>
        )}

        <View style={[ui.card, styles.fare]}>
          <View style={{ flex: 1 }}>
            <Text style={[ui.text, { fontWeight: '800' }]}>
              Tek yolculuk{mode ? ` · ${MODE_LABELS[mode]}` : ''}
            </Text>
            <Text style={ui.muted}>Alındıktan sonra {TICKET_VALID_MIN} dk gösterilir</Text>
          </View>
          <Text style={styles.price}>{formatKM(SINGLE_FARE)}</Text>
        </View>

        <Field
          label="Araç numarası (aracın içinde yazar)"
          placeholder="ör. 713"
          keyboardType="number-pad"
          value={vehicleNo}
          onChangeText={(t) => setVehicleNo(t.replace(/\D/g, '').slice(0, 4))}
          style={styles.big}
          autoFocus={!card}
        />
        <Field label="Hat (isteğe bağlı)" placeholder="ör. 3" value={line} onChangeText={setLine} autoCorrect={false} />

        <Text style={[ui.muted, { marginBottom: 8 }]}>
          Bakiye: {formatKM(wallet.balance)}
          {!short ? ` → alımdan sonra ${formatKM(wallet.balance - SINGLE_FARE)}` : ''}
        </Text>
        {error && <Text style={ui.error}>{error}</Text>}
        {short ? (
          <Button title="Bakiye yükle" onPress={() => router.push('/topup')} />
        ) : (
          <Button title={`${formatKM(SINGLE_FARE)} öde ve bileti al`} onPress={buy} disabled={!wallet.loaded} />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fare: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  price: { color: theme.accent, fontSize: 22, fontWeight: '900' },
  big: { fontSize: 26, fontWeight: '800', letterSpacing: 2, height: 58 },
});
