import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Chips, DemoNote, Field, ScreenHeader, Segmented, ui } from '@/components/WalletUI';
import { api } from '@/lib/api';
import { theme } from '@/lib/theme';
import { TOPUP_AMOUNTS, expiryOk, formatKM, luhnOk, payByCard, redeemCode, useWallet } from '@/lib/wallet';

type Method = 'code' | 'card';

/** Add balance with a code bought at a shop, or with a bank card. */
export default function TopUpScreen() {
  const wallet = useWallet();
  const [method, setMethod] = useState<Method>('code');

  return (
    <KeyboardAvoidingView style={ui.screen} behavior="padding">
      <ScreenHeader title="Bakiye yükle" close />
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        <Text style={[ui.muted, { marginBottom: 12 }]}>Şu anki bakiye: {formatKM(wallet.balance)}</Text>
        <Segmented
          options={[
            { key: 'code', label: 'Market kodu' },
            { key: 'card', label: 'Banka kartı' },
          ]}
          value={method}
          onChange={setMethod}
        />
        {method === 'code' ? <CodeForm /> : <CardForm />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function CodeForm() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [shopAmount, setShopAmount] = useState<number | null>(10);
  const [selling, setSelling] = useState(false);

  const redeem = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    const r = await redeemCode(code);
    setBusy(false);
    if (r.error) return setError(r.error);
    setDone(`${r.amount} KM bakiyene eklendi.`);
    setCode('');
  };

  // Stands in for buying a code at a kiosk.
  const buyAtShop = async () => {
    if (!shopAmount) return;
    setSelling(true);
    setError(null);
    setDone(null);
    try {
      const { body } = await api.sellVoucher(shopAmount);
      if (body.code) setCode(body.code);
      else setError('Kod üretilemedi.');
    } catch {
      setError('Sunucuya ulaşılamadı.');
    }
    setSelling(false);
  };

  return (
    <View>
      <Text style={[ui.text, { marginBottom: 12, lineHeight: 21 }]}>
        Bakkal veya marketten bakiye kodu al (ör. 10 KM), fişteki kodu buraya yaz. Tutar hemen bakiyene eklenir.
        Her kod bir kez kullanılabilir.
      </Text>
      <Field
        label="Bakiye kodu"
        placeholder="KS-XXXX-XXXX"
        value={code}
        onChangeText={(t) => setCode(t.toUpperCase())}
        autoCapitalize="characters"
        autoCorrect={false}
        style={[styles.code]}
      />
      {error && <Text style={ui.error}>{error}</Text>}
      {done && <Text style={ui.success}>{done}</Text>}
      <Button title="Kodu kullan" onPress={redeem} busy={busy} disabled={code.replace(/[^A-Z0-9]/gi, '').length < 8} />

      <View style={[ui.card, { marginTop: 28 }]}>
        <Text style={[ui.text, { fontWeight: '800', marginBottom: 4 }]}>Demo market</Text>
        <Text style={[ui.muted, { marginBottom: 12 }]}>
          Gerçek bir marketten kod alamayacağın için burada bir kod üretilir ve yukarıdaki alana yazılır.
        </Text>
        <Chips values={TOPUP_AMOUNTS} value={shopAmount} onChange={setShopAmount} format={(v) => `${v} KM`} />
        <Button title={`${shopAmount ?? ''} KM'lik kod al`} kind="secondary" onPress={buyAtShop} busy={selling} />
      </View>
    </View>
  );
}

const digitsOf = (t: string) => t.replace(/\D/g, '');

function CardForm() {
  const [amount, setAmount] = useState<number | null>(10);
  const [number, setNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvc, setCvc] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digits = digitsOf(number);

  const pay = async () => {
    if (!amount) return setError('Tutar seç.');
    if (!luhnOk(digits)) return setError('Kart numarası geçersiz.');
    if (!expiryOk(expiry)) return setError('Son kullanma tarihi geçersiz (AA/YY).');
    if (!/^\d{3,4}$/.test(cvc)) return setError('CVC 3 veya 4 haneli olmalı.');
    setError(null);
    setBusy(true);
    await payByCard(amount, digits);
    setBusy(false);
    router.back();
  };

  return (
    <View>
      <DemoNote>
        Ödeme gerçek değildir, karttan para çekilmez. Kart bilgileri kaydedilmez; geçmişte yalnızca son 4 hane görünür.
        Denemek için 4242 4242 4242 4242 kullanabilirsin.
      </DemoNote>
      <Chips values={TOPUP_AMOUNTS} value={amount} onChange={setAmount} format={(v) => `${v} KM`} />
      <Field
        label="Kart numarası"
        placeholder="0000 0000 0000 0000"
        keyboardType="number-pad"
        value={number}
        onChangeText={(t) => setNumber(digitsOf(t).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '))}
        autoComplete="off"
        textContentType="none"
      />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Field
            label="Son kullanma"
            placeholder="AA/YY"
            keyboardType="number-pad"
            value={expiry}
            onChangeText={(t) => {
              const d = digitsOf(t).slice(0, 4);
              setExpiry(d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Field
            label="CVC"
            placeholder="123"
            keyboardType="number-pad"
            secureTextEntry
            value={cvc}
            onChangeText={(t) => setCvc(digitsOf(t).slice(0, 4))}
          />
        </View>
      </View>
      {error && <Text style={ui.error}>{error}</Text>}
      <Button title={amount ? `${formatKM(amount * 100)} öde` : 'Öde'} onPress={pay} busy={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: 22, fontWeight: '800', letterSpacing: 2, color: theme.accent },
});
