# Sarajevo Transport

[English README](README.md)

Saraybosna'daki tramvay, troleybüs ve otobüslerin haritada **tarifeye göre nerede olması gerektiğini**, bir durağa **kaç dakikada geleceğini** ve **kaç durak kaldığını** gösteren mobil uygulama (prototip).

Gerçek zamanlı araç verisi kullanılmaz. Bütün konumlar ve saatler tarifeden (GTFS) hesaplanan tahminlerdir; gecikmeleri göstermez.

İki parçadan oluşur:

| Klasör | Ne yapar |
| --- | --- |
| `server/` | Küçük Node.js sunucusu. Tarifeyi (GTFS) okur, o an yolda olması gereken her seferin konumunu tahmin eder, kalan durak sayısını ve varış süresini hesaplar. |
| `app/` | Expo (React Native) mobil uygulaması, öncelik iPhone. Tam ekran koyu harita: araçlar (tramvaylar merkeze doğru mavi, merkezden mor; turuncu troleybüs, yeşil otobüs), duraklar, durağa dokununca gelecek seferler, araca dokununca önündeki duraklar. |

## Bilgisayarında çalıştırma

Gerekenler: [Node.js](https://nodejs.org) 20 veya üstü, telefonunda **Expo Go** uygulaması (Play Store / App Store).

### 1. Sunucuyu başlat

```bash
cd server
npm install
npm start
```

İlk açılışta tarife dosyası internetten indirilir (yaklaşık 9 MB). `API listening on http://localhost:8080` yazısını görünce hazırdır.

### 2. Uygulamayı başlat

Yeni bir terminalde:

```bash
cd app
npm install
npx expo start
```

Mac'te iPhone simülatöründe açmak için terminalde **i** harfine bas (Xcode gerekir). Gerçek iPhone için ekrana çıkan QR kodu Expo Go ile okut. Telefon ve bilgisayar **aynı Wi‑Fi ağında** olmalı. Uygulama sunucuyu otomatik olarak aynı bilgisayarın 8080 portunda arar.

Sunucu başka bir yerdeyse adresi şöyle verirsin:

```bash
EXPO_PUBLIC_API_URL=https://sunucu-adresin.com npx expo start
```

## Sunucu ayarları (ortam değişkenleri)

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `8080` | Sunucu portu |
| `GTFS_URL` | GitLab'daki `sarajevo_gtfs.zip` | Tarife dosyası adresi |
| `GTFS_PATH` | yok | Tarifeyi yerel bir zip ya da klasörden oku |
| `ESTIMATE_INTERVAL_MS` | `5000` | Araç konumlarının kaç ms'de bir yeniden hesaplanacağı |
| `VOUCHERS_PATH` | `server/data/demo-vouchers.json` | Demo bakiye kodlarının saklandığı dosya |

## Bilet ve kart (DEMO)

Haritadaki **🎫 Biletlerim** düğmesi bir demo cüzdan açar. Hiçbiri KJKP GRAS'a bağlı değildir: biletler ve kartlar yolculukta geçerli değildir, gerçek ödeme alınmaz. Ekranlarda ve biletlerin üzerinde "DEMO" yazar.

- **Bakiye yükleme:** Marketten alınmış gibi bir kodla (`KS-XXXX-XXXX`, her kod bir kez kullanılır) ya da banka kartıyla (sahte ödeme; kart numarası kaydedilmez).
- **Bilet:** Tek yolculuk 2,20 KM. Aracın içinde yazan araç numarası girilir; araç panelindeki "🎫 Bilet" düğmesi hattı kendisi doldurur. Bilet 60 dakika gösterilir.
- **Öğrenci / 65+ kartı:** Vesikalık fotoğraf ve belge (öğrenci belgesi ya da kimlik) yüklenir, demo otomatik onaylar, kart 1 yıl geçerlidir. Geçerli kartı olan bilet almaz.
- **Kontrol ekranı:** Bilet ya da kart; canlı saat, kayan şerit ve QR kodla gösterilir.

Bakiye, biletler, kartlar ve fotoğraflar yalnızca telefonda saklanır. Bakiye kodları sunucuda tutulur. Marketin yerine kodu komut satırından üretebilirsin (sunucu çalışırken):

```bash
cd server
npm run kod -- 10      # 10 KM'lik bir kod
npm run kod -- 20 3    # 20 KM'lik üç kod
```

Uygulamadaki "Demo market" kutusu da aynı işi yapar.

## Nasıl hesaplıyor?

1. **Tarife (GTFS):** Durakların yeri, her hattın durak sırası, güzergâh çizgisi ve her seferin durak saatleri. Kanton Saraybosna Ulaştırma Bakanlığı verisinden gönüllü bir proje tarafından her gün üretilir (`gitlab.com/vekejsn/gtfs-generators`). Sunucu tarifeyi günde bir kez yeniden yükler.
2. **Yoldaki seferler:** Sunucu birkaç saniyede bir, takvime göre bugün çalışan ve şu an ilk durağından çıkmış ama son durağına varmamış her seferi bulur. Gece yarısından sonraki seferler bir önceki günün tarifesine sayılır.
3. **Tahmini konum:** Sefer, tarifeye göre arasında olması gereken iki durağın arasına, geçen süreyle orantılı olarak hattın üzerine yerleştirilir. Uygulama aracı bir önceki tahminden bu yana hat boyunca kaydırır.
4. **Kalan durak:** Aracın hat üzerindeki tahmini yeri ile durak arasındaki durakları sayar.
5. **Varış süresi:** Tarifedeki saatlerden hesaplanır.
6. **Sana en yakın durak:** Telefonda hesaplanır; bunun için konumun sunucuya gönderilmez. Rota planlayıcıda başlangıç ya da varış olarak kendi konumunu seçersen koordinatların rota hesabı için sunucuya gönderilir.

## Bilinen sınırlamalar

- Konumlar ve saatler tahmindir: araç geç kalmışsa, erken gelmişse ya da sefer iptal edildiyse uygulama bunu bilmez.
- Otobüs hatlarının güzergâh çizgileri haritada çizilmez; otobüsler yalnızca araç olarak görünür.

## Testler

```bash
cd server
npm test
```
