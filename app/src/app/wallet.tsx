import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, DemoNote, ScreenHeader, ui } from '@/components/WalletUI';
import { theme } from '@/lib/theme';
import {
  CARD_LABELS,
  type Ticket,
  type TravelCard,
  activeTicket,
  formatKM,
  resetDemo,
  useWallet,
  validCard,
} from '@/lib/wallet';

const clock = (t: number) =>
  new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const day = (t: number) => new Date(t).toLocaleDateString('tr-TR');

/** Re-render every few seconds so "valid" turns into "expired" on time. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Biletlerim: balance, the ticket or card to show a controller, top-up and history. */
export default function WalletScreen() {
  const wallet = useWallet();
  const now = useNow(5_000);
  const ticket = activeTicket(wallet, now);
  const card = validCard(wallet, now);

  const reset = () =>
    Alert.alert('Demoyu sıfırla', 'Bakiye, biletler, kartlar ve yüklenen belgeler silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: resetDemo },
    ]);

  return (
    <View style={ui.screen}>
      <ScreenHeader title="Biletlerim" />
      <ScrollView contentContainerStyle={ui.body}>
        <DemoNote>
          Bu bir demodur. Biletler ve kartlar KJKP GRAS tarafından tanınmaz, yolculukta geçerli değildir.
          Gerçek ödeme alınmaz.
        </DemoNote>

        <View style={[ui.card, styles.balance]}>
          <View style={{ flex: 1 }}>
            <Text style={ui.muted}>Bakiye</Text>
            <Text style={styles.balanceValue}>{formatKM(wallet.balance)}</Text>
          </View>
          <Pressable style={styles.topup} onPress={() => router.push('/topup')}>
            <Text style={styles.topupText}>+ Yükle</Text>
          </Pressable>
        </View>

        <Text style={ui.section}>Kontrolde göster</Text>
        {card && <CardRow card={card} />}
        {ticket && <TicketRow ticket={ticket} now={now} />}
        {!card && !ticket && <Text style={ui.muted}>Geçerli biletin ya da kartın yok.</Text>}

        <Button title="Bilet al" onPress={() => router.push('/buy')} disabled={!wallet.loaded} />
        <Button
          title={card ? 'Kartımı yenile / başka kart' : 'Öğrenci veya 65+ kartı al'}
          kind="secondary"
          onPress={() => router.push('/card')}
        />

        {wallet.cards.filter((c) => c.id !== card?.id).length > 0 && (
          <>
            <Text style={ui.section}>Süresi dolan kartlar</Text>
            {wallet.cards.filter((c) => c.id !== card?.id).map((c) => <CardRow key={c.id} card={c} expired />)}
          </>
        )}

        <Text style={ui.section}>Geçmiş</Text>
        {wallet.history.length === 0 && <Text style={ui.muted}>Henüz işlem yok.</Text>}
        {wallet.history.map((h) => (
          <View key={h.id} style={styles.txn}>
            <View style={{ flex: 1 }}>
              <Text style={ui.text} numberOfLines={1}>{h.note}</Text>
              <Text style={ui.muted}>{day(h.at)} {clock(h.at)}</Text>
            </View>
            <Text style={[styles.txnAmount, { color: h.amount > 0 ? '#6FCF97' : theme.text }]}>
              {h.amount > 0 ? '+' : '−'}{formatKM(Math.abs(h.amount))}
            </Text>
          </View>
        ))}

        <View style={{ height: 24 }} />
        <Button title="Demoyu sıfırla" kind="danger" onPress={reset} />
      </ScrollView>
    </View>
  );
}

function TicketRow({ ticket, now }: { ticket: Ticket; now: number }) {
  const min = Math.max(0, Math.ceil((ticket.validUntil - now) / 60_000));
  return (
    <Pressable style={[ui.card, styles.row]} onPress={() => router.push({ pathname: '/pass', params: { ticket: ticket.id } })}>
      <Text style={styles.rowIcon}>🎫</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>
          Tek yolculuk · araç {ticket.vehicleNo}
          {ticket.line ? ` · hat ${ticket.line}` : ''}
        </Text>
        <Text style={ui.muted}>{min} dk daha geçerli · {clock(ticket.validUntil)}’e kadar</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

function CardRow({ card, expired = false }: { card: TravelCard; expired?: boolean }) {
  return (
    <Pressable
      style={[ui.card, styles.row, expired && { opacity: 0.5 }]}
      onPress={() => router.push({ pathname: '/pass', params: { card: card.id } })}
    >
      <Text style={styles.rowIcon}>{card.kind === 'student' ? '🎓' : '🧓'}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{CARD_LABELS[card.kind]} · {card.name}</Text>
        <Text style={ui.muted}>
          {expired ? 'Süresi doldu' : 'Ücretsiz yolculuk'} · {day(card.validUntil)}’e kadar
        </Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  balance: { flexDirection: 'row', alignItems: 'center' },
  balanceValue: { color: theme.text, fontSize: 32, fontWeight: '900', marginTop: 2 },
  topup: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 16, height: 44, justifyContent: 'center' },
  topupText: { color: theme.bg, fontSize: 16, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8, padding: 14 },
  rowIcon: { fontSize: 26 },
  rowTitle: { color: theme.text, fontSize: 15, fontWeight: '800', marginBottom: 2 },
  chevron: { color: theme.muted, fontSize: 26 },
  txn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  txnAmount: { fontSize: 15, fontWeight: '800', marginLeft: 12 },
});
