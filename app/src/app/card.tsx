import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, DemoNote, Field, ScreenHeader, Segmented, ui } from '@/components/WalletUI';
import { theme } from '@/lib/theme';
import {
  CARD_VALID_DAYS,
  type CardKind,
  SENIOR_AGE,
  applyForCard,
  cardProblem,
  keepPhoto,
  parseBirthDate,
} from '@/lib/wallet';

/** Ask camera or photo library, return the picked image (in the picker's cache). */
function pickImage(aspect: [number, number] | null): Promise<string | null> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: 'images',
    quality: 0.6,
    allowsEditing: aspect != null,
    ...(aspect ? { aspect } : {}),
  };
  return new Promise((resolve) => {
    const take = async (camera: boolean) => {
      try {
        if (camera) {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            Alert.alert('Kamera izni yok', 'Ayarlar’dan kamera iznini açabilir veya galeriden seçebilirsin.');
            return resolve(null);
          }
        }
        const r = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
        resolve(r.canceled ? null : (r.assets[0]?.uri ?? null));
      } catch {
        resolve(null);
      }
    };
    Alert.alert('Fotoğraf ekle', undefined, [
      { text: 'Fotoğraf çek', onPress: () => take(true) },
      { text: 'Galeriden seç', onPress: () => take(false) },
      { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(null) },
    ]);
  });
}

/**
 * Apply for a free-travel card: students with a student certificate, and
 * people aged 65 or over with an ID. In the demo the documents are
 * "checked" automatically and the card is issued for a year.
 */
export default function CardScreen() {
  const [kind, setKind] = useState<CardKind>('student');
  const [name, setName] = useState('');
  const [birth, setBirth] = useState('');
  const [school, setSchool] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const birthDate = parseBirthDate(birth);
  const application = {
    kind,
    name,
    birthDate: birthDate ?? '',
    school: kind === 'student' ? school : null,
    studentNo: kind === 'student' ? studentNo : null,
    photoUri: photo ?? '',
    documentUri: doc ?? '',
  };

  const submit = async () => {
    const problem = cardProblem(application);
    if (problem) return setError(problem);
    setError(null);
    setBusy(true);
    try {
      // Keep the photos in the app's own folder; the picker's copies are temporary.
      const [photoUri, documentUri] = await Promise.all([keepPhoto(photo!, 'foto'), keepPhoto(doc!, 'belge')]);
      const card = await applyForCard({ ...application, photoUri, documentUri });
      router.replace({ pathname: '/pass', params: { card: card.id } });
    } catch {
      setBusy(false);
      setError('Belgeler kaydedilemedi, tekrar dene.');
    }
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior="padding">
      <ScreenHeader title="Ücretsiz yolculuk kartı" close />
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        <DemoNote>
          Demo: belgeler otomatik onaylanır ve kart hemen verilir. Gerçek kart için öğrenci belgen veya kimliğinle
          GRAS satış noktasına gitmen gerekir. Fotoğraflar yalnızca bu telefonda saklanır, hiçbir yere gönderilmez.
        </DemoNote>

        <Segmented
          options={[
            { key: 'student', label: '🎓 Öğrenci' },
            { key: 'senior', label: `🧓 ${SENIOR_AGE} yaş ve üstü` },
          ]}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setDoc(null);
            setError(null);
          }}
        />
        <Text style={[ui.muted, { marginBottom: 14, lineHeight: 19 }]}>
          {kind === 'student'
            ? `Öğrenci belgeni yükle, ${CARD_VALID_DAYS / 365} yıl boyunca tramvay, troleybüs ve otobüse ücretsiz bin.`
            : `${SENIOR_AGE} yaş ve üstü için kimliğini yükle, ${CARD_VALID_DAYS / 365} yıl boyunca ücretsiz bin.`}
        </Text>

        <Field label="Ad soyad" placeholder="ör. Amra Hodžić" value={name} onChangeText={setName} autoCapitalize="words" />
        <Field
          label="Doğum tarihi"
          placeholder="GG.AA.YYYY"
          keyboardType="numbers-and-punctuation"
          value={birth}
          onChangeText={setBirth}
        />
        {kind === 'student' && (
          <>
            <Field label="Okul" placeholder="ör. Univerzitet u Sarajevu" value={school} onChangeText={setSchool} />
            <Field label="Öğrenci numarası" value={studentNo} onChangeText={setStudentNo} autoCorrect={false} />
          </>
        )}

        <View style={styles.photos}>
          <PhotoSlot
            label="Vesikalık fotoğraf"
            uri={photo}
            portrait
            onPress={async () => setPhoto((await pickImage([3, 4])) ?? photo)}
          />
          <PhotoSlot
            label={kind === 'student' ? 'Öğrenci belgesi' : 'Kimlik (ön yüz)'}
            uri={doc}
            onPress={async () => setDoc((await pickImage(null)) ?? doc)}
          />
        </View>

        {error && <Text style={ui.error}>{error}</Text>}
        <Button title="Başvur" onPress={submit} busy={busy} />
        {busy && <Text style={[ui.muted, { textAlign: 'center', marginTop: 8 }]}>Belgeler kontrol ediliyor…</Text>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PhotoSlot({ label, uri, portrait = false, onPress }: {
  label: string;
  uri: string | null;
  portrait?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.slot} onPress={onPress}>
      <View style={[styles.slotBox, portrait && { aspectRatio: 3 / 4 }]}>
        {uri ? (
          <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <Text style={styles.slotPlus}>＋</Text>
        )}
      </View>
      <Text style={styles.slotLabel}>{uri ? `${label} ✓` : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', gap: 12, marginVertical: 8 },
  slot: { flex: 1 },
  slotBox: {
    aspectRatio: 4 / 3,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: theme.border,
    backgroundColor: theme.chip,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  slotPlus: { color: theme.muted, fontSize: 32 },
  slotLabel: { color: theme.text, fontSize: 13, fontWeight: '700', marginTop: 6, textAlign: 'center' },
});
