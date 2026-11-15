# CodePartner — Aşama 10.3 Raporu: Anlatımlı Video Üretim Hattı

Tarih: 2026-11-15 · Dal: `main`

Kullanıcının seçtiği yaklaşım: **Anlatımlı video** (yerleşik). Sahne listesinden her sahneye yerel Z-Image görseli ve yerel Türkçe ses eklenir, ardından altyazı ve kamera hareketiyle FFmpeg'de MP4'e dönüştürülür. Bu aşamada yeni bir indirme yapılmadı.

İşaretler: **PASS (gerçek)** gerçek bileşenle · **PASS (mock)** sahte bağlamla · **NOT TESTED** · **FAIL**.

## 1. Yapılanlar
- **FFmpeg bulucu** (`src/main/video/ffmpeg.ts`):
  - Arama sırası: süreç PATH'i, kayıt defterindeki kullanıcı ve sistem PATH'i, winget paket klasörü (`Gyan.FFmpeg*`). Böylece CodePartner açıkken kurulan FFmpeg de bulunur; bu bilgisayarda süreç PATH'inde yoktu, kayıt defterinden bulundu.
  - `runFfmpeg` argv ile çalışır, kabuk kullanmaz; iptal edilirse FFmpeg süreci sonlandırılır.
  - `probe`: ffprobe JSON çıktısıyla akış bilgisi.
- **Saf yardımcılar** (`compose.ts`):
  - Biçimler: 16:9 = 1920×1080, 9:16 = 1080×1920, 1:1 = 1080×1080. Z-Image görselleri ≈1 MP en-boy oranına uygun üretilir (1344×768, 768×1344, 1024²).
  - Sahne klibi: cover ölçekleme ve kırpma; isteğe bağlı **Ken Burns** (zoompan, sahneler sırayla yakınlaşır/uzaklaşır); 0.3 sn giriş/çıkış solması; ses 48 kHz stereo'ya çevrilip doldurulur; H.264 CRF 20, AAC 192k, 30 fps.
  - Birleştirme: concat demuxer. Altyazı varsa SRT, Segoe UI ve dış çizgiyle yakılır; dosya çalışma klasöründen göreli okunur, böylece Windows yol kaçışı sorunu olmaz. `+faststart` ile web oynatmaya uygun çıktı.
  - Altyazı: anlatım en fazla 2 satırlık parçalara bölünür, süre karakter uzunluğuyla orantılı dağıtılır. Satır uzunluğu biçime göre: 16:9'da 42, 9:16'da 28, 1:1'de 32 karakter.
- **Video servisi** (`video-service.ts`):
  - En fazla 12 sahne. Her sahnede görsel olarak ya istem (Z-Image) ya da var olan dosya kullanılır; ikisi birlikte verilemez.
  - Anlatım yerel TTS ile seslendirilir (Ahenk Cep'te sahne başına duygu seçilebilir). Anlatımsız sahne 3 sn sürer; anlatımlı sahnede sesin ardından 0.5 sn boşluk bırakılır.
  - İlerleme olayları: görsel → ses → klip → birleştirme. İptal desteklenir.
  - Geçici dosyalar her durumda silinir.
  - `.srt` dosyası MP4'ün yanına yazılır; aynı adla bir `.srt` zaten varsa üzerine yazılmaz.
- **Ajan aracı `create_video`:**
  - Proje içinde **yeni** bir `.mp4` (ve `.srt`) oluşturur. Girdi görselleri de proje içinde olmalı (png/jpg/webp).
  - Yazma izni ve dosya kilidi iki dosyayı da kapsar; değişiklik günlüğüne iki kayıt düşülür.
  - **Araca özel 30 dakikalık süre sınırı:** `ToolDefinition.timeoutSec` eklendi; çalışma zamanı genel sınırla bu değerden büyük olanı kullanır.
  - Yalnızca "Ajan video üretebilsin" açıkken, FFmpeg bulunduysa ve ses ortamı kuruluysa modele sunulur. Alt ajanlara açılmaz.
- **Arayüz (Ayarlar → Video üretimi):**
  - FFmpeg, ses ve görsel durumu; ajan anahtarı; biçim, altyazı ve kamera hareketi ayarları.
  - **Sahne düzenleyici** (anlatım ve görsel istemi, sahne ekleme/silme), canlı ilerleme, iptal, videonun uygulama içinde oynatılması.
  - Arayüzden gelen istekte dosya yolu kabul edilmez; şema `image` alanını atar.
  - Önizlemeler `userData/video-preview` klasörüne yazılır ve son birkaçı saklanır.

## 2. Gerçek doğrulama
`npx vitest run -c vitest.live.config.mts tests/live/video.live.test.ts`

| Senaryo | Sonuç | Ayrıntı |
|---|---|---|
| FFmpeg bulma | **PASS (gerçek)** | 9.0.2, winget paket klasöründen (süreç PATH'inde değildi) |
| Var olan görseller + EMA anlatım + altyazı + kamera hareketi, 16:9, 3 sahne | **PASS (gerçek)** | 13.7 sn video **7.7 sn'de** üretildi; ffprobe: h264 1920×1080 30 fps, aac 48 kHz stereo; süre farkı < 0.4 sn; ilerleme sırası doğru |
| Z-Image ile üretilen görseller + EMA, 9:16, 2 sahne | **PASS (gerçek)** | 5.4 sn video **53.7 sn'de** üretildi (ComfyUI soğuk başlatma dahil); 1080×1920 |

**Görsel kontrol:** Çıkarılan karelere baktım.
- Tramvay sahnesinde altyazı iki satıra bölünmüş ve okunaklı. Türkçe karakterler (İ, ş, ğ, ı) doğru. Kamera hareketi görünür.
- Dikey çay sahnesinde görsel istemle uyumlu (Boğaz kıyısında ince belli bardakta çay).
- **Düzeltilen kusur:** Dikey videoda altyazı tek satırda kenardan kenara uzanıyordu. Satır uzunluğu artık biçime göre ayarlanıyor (9:16'da 28 karakter). Düzeltmeden sonra dikey video yeniden üretildi; altyazı artık iki satır ve kenarlardan içeride (57.3 sn, 1080×1920).

## 3. Bulunan ve düzeltilen hatalar
| Hata | Düzeltme |
|---|---|
| Arayüzde video üretiliyor ama oynatıcı boş kalıyordu: kaynak adresi bir sonraki karede `ref` ile atanıyordu, öğe o anda henüz yoktu | Adres React state'inden doğrudan `<video src>` olarak veriliyor. Electron'un H.264/AAC MP4'ü blob üzerinden oynattığı tanı betiğiyle doğrulandı (1920×1080, 13.7 sn) |
| Uzun FFmpeg yolu ayar kartının dışına taşıyordu | Yol satırı kırılabilir |
| Dikey videoda altyazı tek uzun satır | Biçime göre satır uzunluğu |
| Canlı test ikinci çalıştırmada düşüyordu: önceki çalıştırmadan kalan `.srt` vardı, servis tasarım gereği onun üzerine yazmadı | Test başlamadan önce eski çıktıları siliyor |

## 4. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 25 dosya, **306/306** (önceki 296 + 10 yeni) |
| Gerçek video (`video.live`) | PASS: 3/3 (gerçek) |
| E2E (`npm run isolated -- npm run test:e2e`) | PASS: **38/38** (önceki 36 + 2 yeni; biri arayüzden gerçek video üretimi) |

Yeni birim testleri (`tests/video.test.ts`, 10 test):
- FFmpeg argümanları: zoompan kare sayısı ve yönü, solma, ses dolgusu, hareketsiz/sessiz sahne, altyazı yakma ve akış kopyalama, concat listesinde tırnak kaçışı
- SRT zamanı; altyazı parçalama (orantılı süre, 2 satır, biçime göre uzunluk, metin kaybı yok)
- Sahne doğrulaması; eksik bağımlılık hataları (`NO_FFMPEG`, `NO_VOICE`, `NO_IMAGE_GEN`)
- **Gerçek FFmpeg ile, model yerine sentetik görsel ve sesle tam hat:** üretilen + var olan görsel, 1:1 biçim, MP4 + SRT, ilerleme sırası, ffprobe doğrulaması; dikey biçim; altyazısız sahnede `.srt` üretilmemesi; iptal
- `create_video`: 30 dk süre sınırı; mp4 + srt yazma riski; görsel yolu çözümleme; ayardaki biçim; iki değişiklik kaydı; reddedilen durumlar (kapalı, var olan çıktı, olmayan veya proje dışı görsel, çakışan kaynak, uzantılar, 12'den fazla sahne)
- IPC: arayüz isteği dosya yolu taşıyamaz; ayar doğrulaması

E2E:
- **İlk açılış:** Durum satırları görünür; ses ve görsel kurulu olmadığı için düzenleyici gizli ve ajan anahtarı pasif; kapalıyken `create_video` modele sunulmaz.
- **İkinci açılış:** Gerçek ortamla arayüzden tek sahnelik video üretilir; oynatıcı 1920 genişliğinde ve 2 sn'den uzun videoyu yükler.

## 5. Bilinen sınırlamalar / sonraki adımlar
- **Ajanın `create_video`'yu gerçek bir sohbette kendisinin çağırması denenmedi;** sahte bağlamla test edildi. Hat gerçek bileşenlerle doğrulandı.
- Fon müziği, sahne geçiş efektleri (çapraz geçiş) ve logo/filigran yok.
- Video modeli (LTX-2.3, Wan) yok; hareket yalnızca durağan görselde kamera hareketi.
- Lemo-Opuscar ve MG-Styles entegrasyonu bu aşamada yapılmadı.
- Uzun videolarda süre sahne sayısıyla doğrusal artar: soğuk başlatmadan sonra sahne başına ≈10–15 sn (görsel ≈9 sn + ses + klip).
- Kurulum dosyası (installer) bu aşamanın değişiklikleriyle yeniden üretilmedi.
