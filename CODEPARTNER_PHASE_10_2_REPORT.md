# CodePartner — Aşama 10.2 Raporu: Yerel Görsel Üretimi (ComfyUI + Z-Image Turbo)

Tarih: 2026-11-15 · Dal: `main`

Kullanıcı kararları:
- Kurulum onaylandı (≈16 GB indirme).
- VRAM yetmezse bellekteki yerel LLM otomatik boşaltılsın.

İşaretler: **PASS (gerçek)** gerçek bileşenle · **PASS (mock)** sahte sunucu/bağlamla · **NOT TESTED** · **FAIL**.

## 1. Yapılanlar
- **Kurulum modülü** (`src/main/image/comfy-install.ts`):
  - Yalnızca kullanıcı "Kur"a bastığında çalışır.
  - ComfyUI **v0.45.4** sabit etiketten (`git clone --depth 1`) kurulur. Python 3.11–3.13 bulunur, ardından venv, **CUDA PyTorch** (`--index-url …/cu130`) ve ComfyUI gereksinimleri kurulur.
  - Model dosyaları Hugging Face `Comfy-Org/z_image_turbo` deposundan **sabit revizyonla** (`6fc90a3…`) indirilir. İndirme sırasında **SHA-256** hesaplanır; boyut veya özet uyuşmazsa dosya bırakılmaz (`.part` silinir).
  - Var olan doğru boyuttaki dosya yeniden indirilmez.
  - Komutlar argv ile çalışır, kabuk kullanılmaz. Alt süreç ortamına sır aktarılmaz (`minimalEnv`).
  - Kurulumdan sonra **torch'un CUDA'lı olduğu doğrulanır**; değilse CUDA sürümüyle yeniden kurulur.
- **Model seçimi (12 GB VRAM):**
  - `z_image_turbo_int8_convrot` (6.2 GB)
  - `qwen_3_4b_fp8_mixed` (5.6 GB)
  - `ae` (0.34 GB)
  - Hepsi Apache-2.0. Bu seçim ComfyUI'nin resmi `image_z_image_turbo_int8` şablonuyla aynı.
- **ComfyUI servisi** (`comfy-service.ts`):
  - Süreç **yalnızca 127.0.0.1'de**, rastgele boş bir portta ve ilk kullanımda başlar.
  - Özel düğümler kapalı (`--disable-all-custom-nodes`), otomatik tarayıcı açılışı yok. Çıktı, geçici ve kullanıcı klasörleri runtime altında tutulur.
  - **10 dakika boşta kalınca kapanır**; süreç ağacı `taskkill /T` ile sonlandırılır, VRAM serbest kalır.
  - İş akışı CodePartner'daki sabit şablondan üretilir; modelden veya kullanıcıdan ham iş akışı alınmaz.
  - Akış: `/prompt` → `/history` yoklaması → `/view`. ComfyUI yürütme hataları (ör. CUDA bellek hatası) anlaşılır biçimde iletilir; iptal edilince `/interrupt` çağrılır.
- **VRAM boşaltma:** Üretimden önce boş VRAM 7.5 GB'ın altındaysa bellekteki Ollama modelleri boşaltılır (ayar: "Gerekirse yerel LLM'i bellekten boşalt", varsayılan açık). Ollama modeli sonraki istekte kendisi yeniden yükler.
- **Ajan aracı `generate_image`:**
  - Proje içinde **yeni** bir `.png` oluşturur. Var olanın üzerine yazmaz, proje dışına yazamaz.
  - Çıktının PNG imzası doğrulanır, dosya `wx` bayrağıyla yazılır.
  - Yazma izni, dosya kilidi ve değişiklik günlüğüne tabidir.
  - Yalnızca "Ajan görsel üretebilsin" açıkken **ve** ortam kuruluyken modele sunulur. Alt ajan rollerine açılmaz.
- **Arayüz (Ayarlar → Görsel üretimi):**
  - Kurulum: canlı günlük ve dosya başına indirme ilerlemesi.
  - Ajan anahtarı, varsayılan boyut (1024², 1216×832, 832×1216, 768²), adım (4/8/12), VRAM boşaltma ayarı.
  - "Dene": istem girilir, görsel ve üretim bilgisi gösterilir.
  - Lisans notu: ComfyUI GPL-3.0'dır ve ayrı süreç olarak çalışır; modeller Apache-2.0.

## 2. Gerçek doğrulama

### 2.1 Kurulum (uygulamanın kendi modülüyle, gerçek ağ)
`CP_COMFY_INSTALL=1 npx vitest run -c vitest.live.config.mts tests/live/comfy-install.live.test.ts`

| Çalıştırma | Sonuç |
|---|---|
| İlk kurulum (5.8 dk) | ComfyUI ve venv kuruldu; üç model dosyası indirildi ve **SHA-256 doğrulandı**. Ancak **torch CPU sürümü kuruldu** (bkz. §3) |
| Düzeltmeden sonra (2.7 dk) | Var olan modeller yeniden indirilmedi ("zaten var"); torch CUDA olmadığı tespit edilip **CUDA 13.0** sürümüyle yeniden kuruldu: **PASS (gerçek)** |

Diskte: venv ≈4–5 GB, modeller 12.2 GB (`%APPDATA%\CodePartner\runtimes\comfyui`).

### 2.2 Görsel üretimi (RTX 4070 Ti, ComfyUI 0.45.4, PyTorch 2.14.1+cu130)
`npx vitest run -c vitest.live.config.mts tests/live/image.live.test.ts`: **PASS: 3/3 (gerçek)**

| Durum | Boyut | Süre | Not |
|---|---|---|---|
| Soğuk (süreç başlatma + model yükleme + üretim) | 1024×1024 | **42.8 sn** | 1.3 MB PNG |
| Sıcak (model bellekte) | 1216×832 | **8.7 sn** | 0.5 MB PNG |

- **Görsel kontrol:** İki çıktıyı da açıp inceledim; istemlerle örtüşüyorlar.
  - "Akşam İstanbul'da arnavut kaldırımlı sokakta kırmızı nostaljik tramvay" istemi: fotoğraf gerçekliğinde bir sahne, sokak lambaları ve yayalar var.
  - "Düz vektör deniz feneri logosu, turkuaz-beyaz": temiz, minimal bir logo.
  - **Görsel içindeki yazılar anlamsız** (tabelada "BTW KUU" gibi). Model metin çizimini yalnızca Çince ve İngilizce için iddia ediyor; kısıt ajan aracının açıklamasına da yazıldı.
- **GPU belleği:** Ölçüm sırasında başka uygulamalar yaklaşık 8 GB kullanıyordu. Üretim sırasında ≈8.6 GB dolu kaldı, servis kapatılınca ComfyUI'nin belleği serbest kaldı (7.6 GB).
- **Belirlenimcilik:** Aynı seed ve istemle iki üretim **bayt bayt aynı değil.** Bu beklenebilir bir durum (GPU üzerindeki belirlenimci olmayan çekirdekler); test bunu yalnızca kaydediyor, başarı koşulu yapmıyor.

## 3. Bulunan ve düzeltilen hatalar
| Hata | Neden | Düzeltme |
|---|---|---|
| ComfyUI açılır açılmaz kapandı | `--user-directory` var olan bir klasör istiyor | Servis üç klasörü (çıktı, geçici, kullanıcı) başlatmadan önce oluşturuyor |
| `Torch not compiled with CUDA enabled` | `--extra-index-url` kullanıldığında pip Windows'ta PyPI'daki CPU torch'u seçti | Torch adımı `--index-url …/cu130` kullanıyor; kurulumdan sonra `torch.version.cuda` denetleniyor, yoksa CUDA sürümüyle zorla yeniden kuruluyor. Birim testi `--extra-index-url` kullanılmamasını denetliyor |

## 4. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 24 dosya, **296/296** (önceki 285 + 11 yeni) |
| Gerçek kurulum (`comfy-install.live`) | PASS (gerçek) |
| Gerçek üretim (`image.live`) | PASS: 3/3 (gerçek) |
| E2E (`npm run isolated -- npm run test:e2e`) | PASS: **36/36** (önceki 34 + 2 yeni; biri gerçek GPU üretimi) |

Yeni birim testleri (`tests/image.test.ts`, 11 test):
- İş akışının resmi şablonla aynı olması
- Kurulum planı: sabit etiket, CUDA indeksi, sabit revizyon ve SHA-256
- Doğrulamalı indirme: parçalı akış, yönlendirme, yanlış özet, yanlış boyut, HTTP hatası, var olan dosya
- ComfyService (yerel HTTP test sunucusuyla): gönderme, yoklama, PNG, önce VRAM boşaltma, yürütme hatası, boş istem, `NOT_INSTALLED`
- VRAM boşaltma kararı
- `generate_image`: yazma, ayarların kullanılması, üzerine yazmama, kapalıyken hata, geçersiz PNG, proje dışı yol, uzantı ve boyut kısıtı
- IPC doğrulaması

E2E:
- **İlk açılış** (ayrı kullanıcı verisi): "Kur" düğmesi, indirme boyutu ve lisans görünür; ajan anahtarı pasif; `image:generate` anlaşılır bir hata verir; kapalıyken modele `generate_image` sunulmaz.
- **İkinci açılış** (`CODEPARTNER_COMFY_RUNTIME` ile gerçek ortam): Arayüzden "Üret" ile **gerçek GPU üretimi** yapılır; görsel 1024×1024 olarak görünür ve üretim bilgisi doğrudur.

Uygulama kapanınca ComfyUI süreci de sonlandı; geride ComfyUI veya TTS süreci kalmadığı denetlendi.

## 5. Bilinen sınırlamalar / sonraki adımlar
- **Ajan aracı gerçek modelle uçtan uca çalıştırılmadı:** Ajanın `generate_image`'ı kendisinin çağırması sahte bağlamla test edildi. Arayüz ve servis gerçek GPU ile test edildi.
- **VRAM boşaltma gerçek Ollama ile denenmedi;** karar mantığı birim testinde, Ollama boşaltma çağrısı 10.1'de doğrulandı. Ölçüm sırasında bellekte Ollama modeli yoktu.
- Görsel içi metinler (özellikle Türkçe) güvenilir değil.
- Görsel düzenleme (img2img), ControlNet ve büyütme yok; yalnızca metinden görsel.
- İlk üretim soğuk başlatma nedeniyle ≈40 sn sürüyor; ComfyUI 10 dakika boşta kalınca kapanıyor.
- Kurulum dosyası (installer) bu aşamanın değişiklikleriyle yeniden üretilmedi.
