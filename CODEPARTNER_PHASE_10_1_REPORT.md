# CodePartner — Aşama 10.1 Raporu: Yerel Model Yöneticisi ve Türkçe Ses

Tarih: 2026-11-15 · Dal: `main` · Kapsam kullanıcı seçimiyle belirlendi: "Model yöneticisi + Türkçe ses", gereken indirmelere izin verildi.

İşaretler: **PASS (gerçek)** gerçek bileşenle · **PASS (mock)** sahte sunucu/bağlamla · **NOT TESTED** · **FAIL**.

## 1. Yapılanlar

### 1.1 Yerel model yöneticisi (Ayarlar → Yerel modeller)
- **GPU/VRAM izleme** (`src/main/local-ai/gpu.ts`): `nvidia-smi` ile yalnızca okuma (ad, toplam, kullanılan, boş, yük, sürücü). Panelde VRAM çubuğu. Boş VRAM 4 GB'ın altına düşerse başka bir uygulamanın GPU'yu kullandığına dair uyarı gösterilir. Bu, 8.1 doğrulamasında Unreal Editor'ün GPU'yu doldurduğu durumun teşhisi.
- **VRAM planı:** model boyutu + %20 pay ile boş VRAM karşılaştırılır: sığar, sınırda veya kısmen CPU. "VRAM yetersiz" rozeti gösterilir.
- **Ollama yöneticisi** (`src/main/local-ai/ollama-manager.ts`):
  - Kurulu ve bellekte yüklü modeller (`/api/tags` + `/api/ps`).
  - Uygulama içinden **indirme**: NDJSON ilerlemesi canlı aktarılır (en fazla 4 olay/sn) ve iptal edilebilir.
  - **Belleğe yükleme ve boşaltma** (`keep_alive`).
  - **Silme:** yalnızca model adı birebir yazılınca. Bu kural hem arayüzde hem IPC şemasında uygulanır.
  - Model adları sıkı bir desenle doğrulanır; seçenek ve yol enjeksiyonu reddedilir. Bu işlemler ajan araçlarına açılmaz.

### 1.2 Türkçe ses (Ayarlar → Ses (Türkçe))
- **Motorlar:**
  - **EMA Lightning** 1.1.2: tek nötr ses, Apache-2.0.
  - **Ahenk Cep:** 7 duygu stili (nötr, sakin, neşeli, empatik, üzgün, şaşkın, öfkeli) ve 16/8/4 adım. Ağırlıkları CC BY 4.0 lisanslı; atıf panelde gösterilir.
- **Mimari:**
  - `src/main/voice/tts_server.py` ayrı bir Python sanal ortamında çalışan yardımcı süreçtir. `TtsService` bu süreci yönetir ve onunla satır başına JSON üzerinden konuşur.
  - Süreç yalnızca ihtiyaç olduğunda başlar ve 5 dakika boşta kalınca kapanır. Zaman aşımında yeniden başlatılır.
  - **Ortamına sır aktarılmaz:** yalnızca sistem değişkenleri geçer; API anahtarları geçmez.
- **CPU torch:** Ses modeli VRAM'i yerel LLM'e bırakır. İş parçacığı sayısı ayarlanabilir (2/4/8/12).
- **Uzak kod sabitleme:** Ahenk Cep çıkarım kodu Hugging Face'ten **sabit bir revizyonla** indirilir (`345c4cb…`). Ahenk deposu da sabit bir commit'ten kurulur (`8981df9…`).
- **Uygulama içi kurulum** (`tts-install.ts`):
  - Yalnızca kullanıcı "Kur"a bastığında çalışır.
  - Python 3.11–3.13 bulunur, ardından sırayla: venv, CPU torch, `ema-lightning==1.1.2`, soundfile, huggingface_hub, Ahenk.
  - Komutlar argv olarak çalışır, kabuk kullanılmaz. Günlük canlı akar.
- **Ajan aracı `text_to_speech`:**
  - Proje içinde **yeni** bir `.wav` dosyası oluşturur. Var olan dosyanın üzerine yazmaz, proje dışına yazamaz.
  - Yazma izni kurallarına ve dosya kilidine tabidir; değişiklik günlüğüne kaydedilir.
  - Yalnızca "Ajan seslendirebilsin" açıkken **ve** ortam kuruluyken modele sunulur. Alt ajan rollerine açılmaz.
- **Önizleme:** "Dinle" düğmesi sesi `userData/voice-preview` klasörüne yazar ve arayüzde çalar. Bunun için CSP'ye `media-src 'self' blob:` eklendi.

### 1.3 Bu bilgisayardaki kurulumlar (kullanıcı onayıyla)
| Öğe | Konum | Boyut |
|---|---|---|
| Ses ortamı (Python 3.12.10, torch 2.15.0+cpu, ema-lightning 1.1.2, trnorm 0.1.0, soundfile, huggingface_hub) | `%APPDATA%\CodePartner\runtimes\tts\venv` | 773 MB |
| EMA Lightning ağırlıkları, Ahenk Cep (`student.pt`, `decoder.pt`, `ahenk_cep.py`) | `%APPDATA%\CodePartner\runtimes\tts\hf` | ≈70 MB |

Önceki adımda kurulanlar: FFmpeg 9.0.2, Ollama 0.40.16, `gemma4:12b` (bkz. `CODEPARTNER_REAL_MODEL_VALIDATION.md`).

### 1.4 Sohbette sesli okuma (10.1 eki)
- **"Sesli oku" düğmesi:** Her asistan yanıtının altında, ses ortamı kuruluysa görünür. Okuma sırasında "Durdur (parça/toplam)" düğmesine dönüşür. Yeni bir okuma öncekini durdurur.
- **Metin hazırlama** (`src/shared/speech-text.ts`):
  - Kod blokları "(kod bloğu)" diye okunur; içerikleri okunmaz.
  - Bağlantılarda yalnızca görünen metin okunur, çıplak adresler "bağlantı" diye geçer.
  - Başlık, liste, alıntı, kalın/italik işaretleri, HTML etiketleri ve metin protokolü araç blokları okunmaz. Tablo hücreleri virgülle okunur.
  - Sayı, tarih ve para birimlerinin okunuşu TTS motoruna bırakılır.
- **Akışlı oynatma:** Yanıt cümle sınırlarında parçalara bölünür; ilk parça en fazla 160, diğerleri en fazla 400 karakter. Bir parça çalarken sonraki üretilir, böylece uzun yanıtlarda ilk ses kısa sürede başlar. Geçici WAV dosyaları okunduktan hemen sonra silinir (`voice:read`).
- **Otomatik okuma** (Ayarlar → Ses → "Yanıtları otomatik sesli oku", varsayılan kapalı): Yalnızca açık sohbetin tamamlanan yanıtını okur. Pencereye `autoplayPolicy: no-user-gesture-required` eklendi.
- **CSP düzeltmesi:** Derlenmiş uygulamanın CSP'si (`electron.vite.config.ts`) `blob:` sesini engelliyordu. Bu engel 10.1'deki "Dinle" önizlemesini de bozuyordu ve E2E onu yakalamıyordu. `media-src 'self' blob:` eklendi.
- **Testlerde ses:** E2E uygulamanın sesini ana süreçten kapatır (`webContents.setAudioMuted`); kullanıcının hoparlörüne ses gitmez, medya olayları yine çalışır.

## 2. Gerçek doğrulama

### 2.1 Türkçe ses (gerçek modeller, CPU, 8 iş parçacığı)
`npx vitest run -c vitest.live.config.mts tests/live/voice.live.test.ts`: **PASS: 4/4 (gerçek).** Ağırlıklar önbellekteyken yapılan ölçümler:

| Motor | Ses | Üretim | Gerçek zamana göre |
|---|---|---|---|
| EMA, ilk istek (model yükleme dahil) | 7.48 sn | 1.17 sn | 6.4× |
| EMA, sıcak | 2.52 sn | 0.45 sn | 5.7× |
| Ahenk Cep, neşeli, 16 adım | 2.64 sn | 0.76 sn | 3.5× |
| Ahenk Cep, üzgün, 8 adım | 2.80 sn | 0.39 sn | 7.2× |
| Ahenk Cep, şaşkın, 4 adım | 2.68 sn | 0.35 sn | 7.7× |

- Çıktı geçerli bir WAV: 48 kHz, mono, PCM 16 bit, sessiz değil. Başlıktaki süre bildirilen süreyle aynı.
- Geçersiz istekler yardımcı süreçte reddedildi (`BAD_PATH`, `BAD_SPEED`, `TOO_LONG`); süreç ayakta kaldı ve sonraki istek başarılı oldu.
- İlk kurulumdaki **soğuk** çalıştırmada (ağırlık indirmesi dahil) EMA ilk isteği 16.7 sn sürdü.
- **Anlaşılırlık kontrolü:** Üretilen sesler bilgisayardaki faster-whisper-small ile yazıya döküldü:
  - "Randevunuz 14.10.2026 saat 09:30'da; ücret 1.250 TL" → "randevunuz 14 Ekim 2026 saat 9.30'da, ücret 1250 lirası". Tarih, saat ve para birimi Türkçe okunuşuyla seslendirildi.
  - Diğer üç cümle birebir doğru döküldü.

### 2.2 Yerel model yöneticisi
- GPU okuma bu makinede gerçek: RTX 4070 Ti, 12 282 MiB, sürücü 621.14.
- Ollama işlemleri (liste, yükle/boşalt, indir, sil) birim testlerinde gerçek HTTP ve NDJSON üzerinden yerel bir test sunucusuyla, E2E'de sahte Ollama ile sınandı. Bu işlemler **gerçek Ollama 0.40.16'ya karşı uygulama içinden çalıştırılmadı**; kullanıcının modellerine dokunmamak için silme ve indirme bilinçli olarak denenmedi. `/api/tags` ve `/api/ps` biçimleri gerçek sunucunun 8.1'deki yanıtlarıyla aynı.

## 3. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 23 dosya, **285/285** (önceki 257 + 19 `tests/local-ai.test.ts` + 9 `tests/speech-text.test.ts`) |
| Gerçek ses (`tests/live/voice.live.test.ts`) | PASS: 4/4 (gerçek) |
| E2E (`npm run isolated -- npm run test:e2e`) | PASS: **34/34** (önceki 32 + 2 yeni adım: model yöneticisi ve ses ayarları; sohbette sesli okuma **gerçek TTS ile**) |

Yeni birim testlerinin kapsamı:
- nvidia-smi ayrıştırma ve VRAM kararları
- model adı doğrulama (enjeksiyon dahil)
- NDJSON ilerlemesinin paket sınırında bölünmesi
- Ollama liste, yükle/boşalt, indir (başarı ve hata), sil (404 dahil), sunucu kapalı durumu
- kurulum planında sabit sürümler ve kabuksuz çalışma
- yardımcı süreç ortamına sır sızmaması
- `NOT_INSTALLED` hatası
- `text_to_speech` aracı: risk, oluşturma, değişiklik kaydı, stil kısıtı, üzerine yazmama, kapalıyken hata, proje dışı yol, uzantı ve uzunluk sınırı, alt ajanlara kapalılık
- IPC: silme onayı ve ses ayarlarının doğrulanması

E2E'ye eklenen adım:
- Ses kapalıyken modele giden hiçbir istekte `text_to_speech` aracı yok.
- GPU satırı görünür.
- Yükle → "bellekte" → Boşalt (`keep_alive` 10m / 0).
- İndirme ilerlemesi akar ve model listeye eklenir.
- Silme: IPC'de ad uyuşmazsa reddedilir ve sunucuya istek gitmez; arayüzde ad birebir yazılmadan düğme pasif kalır; doğru adla silinir.
- Ses bölümünde, ayrı kullanıcı verisinde "Kurulu değil" ve "Kur" düğmesi görünür, atıf görünür; önizleme anlaşılır bir hata verir.

E2E sesli okuma adımı (ikinci açılışta gerçek ses ortamıyla, `CODEPARTNER_TTS_RUNTIME`):
- "Sesli oku" düğmesi gerçek EMA sesiyle WAV üretir; ses yüklenir (süre > 0.5 sn) ve okuma bitince düğme geri döner.
- Okuma başlar başlamaz durdurulabilir; oynatıcı duraklar.
- Ayardan otomatik okuma açılır; yeni yanıt tamamlanınca kendiliğinden okunmaya başlar.
- Ses ortamı yoksa düğme gizlenir (ortamın kurulu olmadığı bilgisayarlar için ayrı dal).

E2E'de yapılan düzeltmeler (beklentiler değişmedi):
- Mevcut "Yenile" düğmesi artık tam adla aranıyor, çünkü yeni panelde "…durumunu yenile" düğmesi var.
- Silme simgesi "Modeli sil" olarak adlandırıldı.

## 4. Bilinen sınırlamalar / sonraki adımlar
- **Gerçek Ollama'ya karşı uygulama içi indirme ve silme yapılmadı** (bkz. §2.2).
- **Uygulama içi ses kurulumu ("Kur" düğmesi) gerçek internetle uçtan uca çalıştırılmadı.** Aynı paketler aynı sırayla elle kuruldu ve çalıştı; kurulum modülünün komut planı birim testinde doğrulandı.
- **Ahenk Cep tarayıcı (WebGPU/ONNX) sürümü eklenmedi.** Model deposunda ONNX dosyaları var (`onnx/*.onnx`), ileride renderer içinde sunucusuz çalıştırılabilir.
- **Büyük Ahenk modeli (VoxCPM2 + LoRA) eklenmedi:** yaklaşık 8 GB VRAM ister ve model kartına göre A100'de bile gerçek zamandan yavaş.
- **Sesli okuma CPU'da çalışır:** uzun yanıtlarda ilk parça yaklaşık 1–3 sn içinde başlar (EMA). Oyun gibi ağır bir uygulama açıkken iş parçacığı ayarı düşürülebilir.
- **Akış sırasında okuma yok:** otomatik okuma yanıt tamamlanınca başlar, kelime kelime akış okunmaz.
- **Ahenk Cep atfı:** CC BY 4.0 gereği, üretilen sesler yayımlanırsa atıf yapılmalı. Atıf metni panelde ve `AHENK_ATTRIBUTION` sabitinde.
- **Kurulum dosyası** bu aşamanın değişiklikleriyle yeniden üretilmedi (son kurulum dosyası 0.2.1).
