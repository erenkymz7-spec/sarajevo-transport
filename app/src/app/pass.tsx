import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Animated, Easing, Image, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { Button, DEMO_RED, ScreenHeader, ui } from '@/components/WalletUI';
import { MODE_LABELS } from '@/lib/format';
import { CARD_LABELS, type Ticket, type TravelCard, removeCard, useWallet } from '@/lib/wallet';

const two = (n: number) => String(n).padStart(2, '0');
const clock = (t: number) => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};
const day = (t: number) => new Date(t).toLocaleDateString('tr-TR');
const birthday = (iso: string) => iso.split('-').reverse().join('.');

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * What you show a ticket inspector: the ticket or card, a running clock and
 * a moving stripe (so a screenshot is easy to tell apart), and a QR code.
 */
export default function PassScreen() {
  const { ticket: ticketId, card: cardId } = useLocalSearchParams<{ ticket?: string; card?: string }>();
  const wallet = useWallet();
  const now = useNow();
  const ticket = ticketId ? wallet.tickets.find((t) => t.id === ticketId) : undefined;
  const card = cardId ? wallet.cards.find((c) => c.id === cardId) : undefined;

  if (!ticket && !card) {
    return (
      <View style={ui.screen}>
        <ScreenHeader title="Kontrol" />
        <Text style={[ui.muted, { padding: 16 }]}>{wallet.loaded ? 'Bulunamadı.' : 'Yükleniyor…'}</Text>
      </View>
    );
  }

  const valid = (ticket?.validUntil ?? card!.validUntil) > now;
  const color = !valid ? '#4F5B66' : ticket ? '#2F80ED' : card!.kind === 'student' ? '#27AE60' : '#B36BFF';

  const remove = () =>
    Alert.alert('Kartı sil', 'Kart ve yüklenen fotoğraflar bu telefondan silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: () => (removeCard(card!.id), router.back()) },
    ]);

  return (
    <View style={ui.screen}>
      <ScreenHeader title={ticket ? 'Biletim' : CARD_LABELS[card!.kind]} />
      <ScrollView contentContainerStyle={ui.body}>
        <View style={[styles.pass, { backgroundColor: color }]}>
          <Watermark />
          <View style={styles.passTop}>
            <Text style={styles.passKind}>{ticket ? 'TEK YOLCULUK' : CARD_LABELS[card!.kind].toUpperCase()}</Text>
            <Text style={styles.passStatus}>{valid ? 'GEÇERLİ' : 'SÜRESİ DOLDU'}</Text>
          </View>

          {ticket ? <TicketBody ticket={ticket} now={now} /> : <CardBody card={card!} />}

          <LiveStrip running={valid} />
          <Text style={styles.clock}>{clock(now)}</Text>
          <Text style={styles.demoLine}>DEMO · YOLCULUKTA GEÇERLİ DEĞİLDİR</Text>
        </View>

        <View style={styles.qrBox}>
          <QRCode
            value={JSON.stringify(
              ticket
                ? { demo: true, type: 'ticket', id: ticket.id, vehicle: ticket.vehicleNo, line: ticket.line, until: ticket.validUntil }
                : { demo: true, type: card!.kind, number: card!.number, until: card!.validUntil },
            )}
            size={180}
            backgroundColor="white"
          />
          <Text style={styles.qrHint}>Kontrolör bu kodu okutur</Text>
        </View>

        {card && <Button title="Kartı sil" kind="danger" onPress={remove} />}
      </ScrollView>
    </View>
  );
}

function TicketBody({ ticket, now }: { ticket: Ticket; now: number }) {
  const left = Math.max(0, ticket.validUntil - now);
  return (
    <View>
      <View style={styles.bigRow}>
        <Info label="Araç" value={ticket.vehicleNo} big />
        {ticket.line ? <Info label="Hat" value={ticket.line} big /> : null}
        <Info label="Kalan" value={`${Math.floor(left / 60_000)}:${two(Math.floor((left % 60_000) / 1000))}`} big />
      </View>
      <View style={styles.bigRow}>
        {ticket.mode ? <Info label="Araç türü" value={MODE_LABELS[ticket.mode]} /> : null}
        <Info label="Alındı" value={clock(ticket.boughtAt).slice(0, 5)} />
        <Info label="Geçerlilik" value={`${clock(ticket.validUntil).slice(0, 5)}'e kadar`} />
      </View>
    </View>
  );
}

function CardBody({ card }: { card: TravelCard }) {
  return (
    <View style={styles.cardRow}>
      <Image source={{ uri: card.photoUri }} style={styles.photo} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={styles.name} numberOfLines={2}>{card.name}</Text>
        <Info label="Kart no" value={card.number} />
        <Info label="Doğum tarihi" value={birthday(card.birthDate)} />
        {card.school ? <Info label="Okul" value={`${card.school}${card.studentNo ? ` · ${card.studentNo}` : ''}`} /> : null}
        <Info label="Geçerlilik" value={`${day(card.validUntil)}'e kadar`} />
      </View>
    </View>
  );
}

function Info({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={big ? { flex: 1 } : { flexShrink: 1 }}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={big ? styles.infoBig : styles.infoValue} numberOfLines={2}>{value}</Text>
    </View>
  );
}

/** A band that keeps sliding while the pass is valid: a screenshot shows it frozen. */
function LiveStrip({ running }: { running: boolean }) {
  const [x] = useState(() => new Animated.Value(0));
  const { width } = useWindowDimensions();
  useEffect(() => {
    if (!running) return;
    const anim = Animated.loop(
      Animated.timing(x, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }),
    );
    anim.start();
    return () => anim.stop();
  }, [running, x]);
  const translateX = x.interpolate({ inputRange: [0, 1], outputRange: [-120, width] });
  return (
    <View style={styles.strip}>
      <Animated.View style={[styles.stripBar, { transform: [{ translateX }] }]} />
    </View>
  );
}

function Watermark() {
  return (
    <View pointerEvents="none" style={styles.watermark}>
      {Array.from({ length: 6 }, (_, i) => (
        <Text key={i} style={styles.watermarkText}>DEMO  DEMO  DEMO  DEMO</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pass: { borderRadius: 20, padding: 18, overflow: 'hidden' },
  passTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  passKind: { color: 'white', fontSize: 15, fontWeight: '900', letterSpacing: 1 },
  passStatus: { color: 'white', fontSize: 13, fontWeight: '900', backgroundColor: 'rgba(0,0,0,0.25)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  bigRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  cardRow: { flexDirection: 'row', gap: 14, marginBottom: 12 },
  photo: { width: 96, height: 128, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.2)' },
  name: { color: 'white', fontSize: 20, fontWeight: '900' },
  infoLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  infoValue: { color: 'white', fontSize: 15, fontWeight: '700' },
  infoBig: { color: 'white', fontSize: 30, fontWeight: '900' },
  strip: { height: 10, borderRadius: 5, backgroundColor: 'rgba(0,0,0,0.25)', overflow: 'hidden', marginTop: 4 },
  stripBar: { width: 120, height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.9)' },
  clock: { color: 'white', fontSize: 40, fontWeight: '900', textAlign: 'center', marginTop: 10, fontVariant: ['tabular-nums'] },
  demoLine: { color: 'white', fontSize: 12, fontWeight: '900', textAlign: 'center', marginTop: 6, backgroundColor: DEMO_RED, borderRadius: 6, paddingVertical: 4, overflow: 'hidden' },
  watermark: { ...StyleSheet.absoluteFill, justifyContent: 'space-around', transform: [{ rotate: '-18deg' }, { scale: 1.4 }] },
  watermarkText: { color: 'rgba(255,255,255,0.08)', fontSize: 34, fontWeight: '900', letterSpacing: 4 },
  qrHint: { color: '#4F5B66', fontSize: 13, marginTop: 8 },
  qrBox: { alignItems: 'center', backgroundColor: 'white', borderRadius: 20, padding: 18, marginTop: 16, marginBottom: 8 },
});
