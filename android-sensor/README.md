# İç Sensör Köprüsü (Android)

Xiaomi **LYWSD03MMC** sıcaklık/nem sensörünü Bluetooth ile okuyup yaklaşık **30 dakikada bir**
istanbulunhavasi.com'un Worker'ına gönderen küçük Android uygulaması. Sensörün kendi Wi-Fi'ı yoktur;
bu telefon köprü görevi görür.

Telefonda **barometre** varsa (ör. Galaxy S21 FE) aynı turda basıncı da okur ve `/api/pressure/ingest`
ucuna gönderir; bu değer sitedeki **Balkon** istasyonunun basıncı olur. Termometre seçmek zorunlu değildir:
seçilmezse uygulama yalnızca basınç gönderir.

```
telefon barometresi --HTTPS POST--> /api/pressure/ingest --> D1 (phone_pressure_history)
                                   ayar: son 7 günde MGM Eyüpsultan deniz seviyesi basıncıyla eşleşen
                                   ölçümlerin farklarının ortancası eklenir (yükseklik + sensör sapması)
                                   okuma: /api/pressure, /api/stations/balkon
```

Ayar için en az 6 eşleşme (yaklaşık 3 saat) gerekir; o zamana kadar, telefon 75 dakikadan uzun
sessiz kalırsa ya da ayar tutarsızlaşırsa Balkon eskisi gibi MGM Eyüpsultan basıncını gösterir.

```
LYWSD03MMC --Bluetooth--> bu uygulama --HTTPS POST--> /api/indoor/ingest --> D1 (indoor_sensor_history)
                                                                   okuma:  /api/indoor, /api/indoor/history
```

## Kurulum (telefonda)

1. APK'yı indirip kurun: https://github.com/mhsnlsy/gfs-watch/releases/download/ic-sensor-latest/Ic-Sensor.apk
   ("Bilinmeyen kaynaklardan yükleme" izni istenirse verin.)
2. Uygulamada: gönderim anahtarını (`INDOOR_INGEST_TOKEN`) yapıştırın.
3. **1. İzinleri ver** → **2. Sensörü ara ve seç** → **3. Pil kısıtlamasını kaldır** → **4. Başlat**.
   Yalnızca basınç için 1. ve 2. adımlar atlanabilir.
4. Telefon sensörün yakınında (birkaç metre), şarjda ve internete bağlı kalmalı.

Sunucu tarafında `INDOOR_INGEST_TOKEN` GitHub secret'ı tanımlı olmalı; `deploy-stations-worker.yml`
bunu Cloudflare'e secret olarak aktarır. Secret yoksa uç kapalı kalır (404).

## Nasıl okur

- **Orijinal Xiaomi yazılımı:** GATT bağlantısıyla (EBE0CCB0 servisi) tek ölçüm alır ve bağlantıyı keser.
  Ek ayar gerekmez.
- **Özel yazılım (ATC1441 / pvvx):** bağlantı kurmadan reklam paketindeki (0x181A) ölçümü okur.
  Orijinal yazılım yanıt vermezse otomatik denenir.

Gönderilemeyen ölçümler telefonda (en fazla 48 adet) saklanır ve bir sonraki turda sırayla gönderilir;
sunucu en fazla 6 saat öncesine kadar damgayı kabul eder.

## Sesli sabah bülteni (1.2.0, oynatıcı 1.4.0)

Uygulama her gün seçilen saatte (varsayılan 08:00) `https://istanbulunhavasi.com/api/bulletin?format=text`
adresinden İstanbul hava bültenini alır ve telefonun Türkçe metin okuma sesiyle (önce Google sesi) okur.
Metni `istanbul-gfs-worker` kural tabanlı üretir: Balkon ölçümü ve basınç eğilimi, bugünün yağışı (ECMWF),
önümüzdeki günlerin kar/yağmur uyarıları ve son GFS/ECMWF çıktılarındaki değişiklikler.

- Ayrı alarm ve kısa ömürlü `mediaPlayback` servisiyle çalışır; basınç/termometre gönderimine dokunmaz.
- Saat ve aç/kapa uygulamadaki **Sesli sabah bülteni** bölümündedir.
- 1.4.0'dan beri metin önce seçili sesle dosyaya okutulur ve oynatıcıyla çalınır: duraklat/devam,
  10 sn geri/ileri, süre çubuğu ve ses perdesini bozmadan 0,75×–2× hız. Aynı düğmeler bildirimde ve
  kilit ekranındaki medya kontrollerinde de var. Hız ayarı sabah bültenine de uygulanır.
- **Ses seç** telefondaki bütün motorların kurulu Türkçe seslerini listeler; **Otomatik** en doğal sesi
  (önce internetli Google sesi, yoksa telefondaki en yüksek kaliteli ses) seçer. İnternetli ses açılamazsa
  telefondaki sese, dosyaya okutma olmazsa doğrudan okumaya döner.
- Türkçe ses yoksa **Türkçe sesi kontrol et** ses verisi ekranını açar.
- Yeniden başlatma, güncelleme ve saat dilimi değişiminde alarm kendiliğinden yeniden kurulur.

## Telegram ev botu (1.3.1)

Uyarıların geldiği Telegram sohbetinde **ev** yazınca iç sensör, Balkon (sıcaklık, nem, hissedilen, basınç)
ve elektrik/internet durumu gelir. Bot yalnızca `CHAT_ID` sohbetine cevap verir; başka sohbetlerden gelen
mesajlar sessizce yok sayılır. Grupta tanınmayan düz yazılara karışmaz. Kamera kullanılmaz (1.3.1'de
fotoğraf özelliği kaldırıldı).

```
Telegram --webhook--> istanbulunhavasi.com/api/home-bot/telegram --> /api/home-bot/telegram
                      (gizli başlık bot anahtarından türetilir)
telefon --30 sn--> /api/home-bot/poll   (şarj durumu, pil)
```

- Elektrik bilgisi telefonun şarj durumundan gelir: telefon yokluyor ve şarjdaysa elektrik ve internet
  var; yokluyor ama şarjda değilse elektrik kesik ya da kablo çıkmış olabilir; 3 dakikadır haber yoksa
  elektrik ya da internet kesik olabilir. Tuya Balkon sensörü çevrimdışıysa o da yazılır.
- Telefon yeniden başlarsa uygulamayı bir kez açmak yeterli.

Sunucu tarafında `TELEGRAM_TOKEN` ve `CHAT_ID` GitHub secret'ları (radar uyarılarıyla aynı bot) gerekir;
`deploy-stations-worker.yml` bunları Cloudflare'e aktarır ve Telegram webhook'unu kaydeder.

## Uydu testi (1.5.0)

"Uydu testini başlat" telefonun GPS çipini 5 dakika dinler ve ham GNSS ölçümü verip vermediğini sayar:
L1 ve L5/E5a taşıyıcı faz (ADR), ikinci frekans, hangi uydu sistemleri ve izlemenin kesintisiz olup olmadığı.
Havadaki su buharı (troposfer gecikmesi) için L1 taşıyıcı faz, iyonosfer (TEC) için çift frekans gerekir.

- Hassas konum izni ister; test sırasında ekran açık kalır. Telefonu balkona ya da açık pencerenin önüne koyun.
- Android 12+ telefonda test boyunca "tam izleme" istenir (aralıklı izleme kapanır).
- Ham ölçümler saklanmaz; yalnızca özet ve karar `POST /api/gnss/probe` ile gönderilir (iç sensör anahtarı).
- Son sonuçlar: `GET /api/gnss/probe` (istanbulunhavasi.com üzerinden de) ve "Check phone satellite test" iş akışı.

## Yerel yapay zekâ (1.6.0)

Telefon, internete gerek kalmadan çalışan küçük bir dil modelini (Qwen3-4B-Instruct-2507, Q4_0, Apache-2.0 lisans,
yaklaşık 2,4 GB) kendi işlemcisinde çalıştırır. Model kaynağı: `unsloth/Qwen3-4B-Instruct-2507-GGUF`, dosya
`Qwen3-4B-Instruct-2507-Q4_0.gguf` (sha256 `e0ba675d86ab277c61701c6793659b2ae801d95e3be791464c321e6fbf613be2`).
Çekirdek llama.cpp (b13209, MIT) ile derlenir.

- **Kurulum:** "Yerel yapay zekâ" bölümünde Wi-Fi açıkken "Modeli indir"e basın; indirme bitince dosya doğrulanır.
  Sonra "Yapay zekâ açık" anahtarını açın. Servis çalışırken model belleğe yüklenir (ilk yükleme yaklaşık 1 dakika).
- **Telegram:** özel sohbette bota düz yazı yazmak yeterli. Grupta `/sor soru` ya da botun mesajına yanıt verin.
  `/es` (veya `es:` ile başlayan mesaj) İspanyolca sohbeti başlatır; botun cevabına yanıt vererek sohbet sürer.
  Telefon kapalı ya da model hazır değilse bot bunu söyler ve eski komutlarla cevap verir.
- **Sabah bülteni:** "Bülteni yapay zekâ yazsın" açıksa telefon bülten saatinden birkaç dakika önce şablon metni daha
  doğal bir dille yeniden yazar. Metin sayı uydurursa ya da kısalırsa şablon metin okunur.
- **Hız:** S21 FE'de kısa bir cevap genelde 10–30 saniye sürer. Telefon boşta iken hava verisini önceden işler;
  bu yüzden ilk soru dışında beklemeler kısadır. Uzun cevaplar daha yavaştır.
- **Sunucu tarafı:** istasyon worker'ı soruları `home_ai_jobs` tablosunda sıraya koyar; telefon
  `/api/home-ai/next` ile işi çeker, `/api/home-ai/result` ile cevabı gönderir. Hava bağlamı
  `/api/ai/context` adresinden gelir. Durum: `/api/home-ai/health`.

## Geliştirme

```bash
cd android-sensor
gradle :app:testDebugUnitTest :app:assembleDebug   # Android SDK 36 + JDK 17
```

`debug.keystore` bilerek depoda tutulur: her derleme aynı imzayı taşır, böylece yeni sürüm eskisinin
üstüne ayarlar silinmeden kurulabilir. Bu anahtar yalnızca bu kişisel yan yüklemeli uygulama içindir.
