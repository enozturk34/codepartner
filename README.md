# CodePartner

Windows 11 için masaüstü AI kodlama ajanı. Yerel modellerle (Ollama, LM Studio; hedef Gemma 4 12B) ve bulut modellerle (OpenRouter, OpenAI uyumlu özel sağlayıcılar) çalışır. Arayüz Türkçedir.

> **Sürüm 1.0.0 (Stable):** Son kalite kontrol sürümü — yeni özellik yok. Uzun model yanıtlarının 120 sn'de kesilmesi düzeltildi (bağlantı + boşta kalma zaman aşımı), yanıt vermeyen bulut model akıllı yönlendirmede 15 dk seçilmez, kapanışta Creative Studio süreçleri sonlanır. Gerçek modellerle (gemma4:12b, Claude Opus 5.5, OpenRouter), gerçek GPU'yla (Z-Image, TTS, FFmpeg) ve gerçek kurulumla (temiz kurulum, 0.5.0'dan yükseltme, kaldırma/yeniden kurulum) test edildi. Kurulum dosyası imzasızdır (SmartScreen uyarısı). Ayrıntı: [CODEPARTNER_1.0.0_RELEASE_REPORT.md](CODEPARTNER_1.0.0_RELEASE_REPORT.md) · [sürüm notları](CODEPARTNER_RELEASE_NOTES.md) · [test raporu](CODEPARTNER_FINAL_TEST_REPORT.md) · [güvenlik](CODEPARTNER_SECURITY_REPORT.md).
>
> **Sürüm 0.5.0:** Sohbet içi animasyonlu plan listesi ve ajanın seçenekli soru kartı; **Claude Code** (Fable/Opus/Sonnet/Haiku, sürüm adları canlı katalogdan) model seçicide ve bölümlere ayrılmış seçici (Yerel · Ücretsiz → Claude Code · Ücretli → OpenRouter · son 5 model); **Yeni sohbet** önce klasör sorar; Gezgin'de **"CodePartner ile aç"** (Ayarlar → Genel); proje **.mcp.json** sunucuları (onaylı) ve `/mcp` penceresi; **masaüstü bildirimleri**; **Skills** (`.codepartner/skills`, `.claude/skills`) ve **özel komutlar** (`/` menüsü); canlı komut çıktısı; `CLAUDE.md` desteği; kenar çubuğunda **Tümü** görünümü ve çalışan/tamamlanan oturum göstergeleri. Ayrıntı: [CODEPARTNER_RELEASE_0_5_0_REPORT.md](CODEPARTNER_RELEASE_0_5_0_REPORT.md).
>
> **Aşama 10.8 (Creative Studio ve yaratıcı yetenek kaydı):** Kenar çubuğunda **Creative Studio**: yaratıcı yetenekler altı kategoride (Image Generation, Image Editing, Design & Styling, Marketing Creatives, Brand Design, Creative Analysis). Merkezi kayıt bilgisayardaki skill'leri keşfeder (kurulum/indirme yapmaz), bağımlılık, lisans, maliyet, Local/Cloud ve sağlık durumunu gösterir. Entegre: **mg-styles-15** ve **Lemo-Opuscar** (ajanın yazdığı HTML tasarım/film sayfasını kütüphanenin kendi oluşturucusuyla PNG/JPG kareye ya da MP4'e çevirir), **Z-Image Turbo** (mevcut ComfyUI) ve **görsel kompozisyon analizi** (vision). Entegre edilemeyenler (ör. ücretli bulut TTS kullanan kukumavnet-video) nedenleriyle ayrı listede; görsel düzenleme ve stil dönüştürme için kurulu iş akışı olmadığı açıkça yazılır. Ajan `creative_catalog` / `creative_run` araçlarını kullanır; Orchestrator yaratıcı görevleri kayda yönlendirir; Manual'da kullanıcının görev seçimi değişmez, Free'de yalnızca ücretsiz ve yerel yetenek çalışır (backend). Ajan Merkezi → Yaratıcı yetenekler sekmesi. Ayrıntı: [CODEPARTNER_PHASE_10_8_REPORT.md](CODEPARTNER_PHASE_10_8_REPORT.md).
>
> **Aşama 10.7 (GPU kaynak yöneticisi ve model zamanlayıcı):** Kenar çubuğunda **Kaynaklar** paneli: GPU kullanımı, VRAM, GPU sıcaklığı/güç (nvidia-smi), CPU, RAM, disk, Ollama/ComfyUI/TTS/FFmpeg süreçleri; okunamayan değer "—" ve nedeniyle (sahte değer yok). Model kartları (durum, ölçülen/tahmini VRAM, aktif görev, yükleme süresi, boşalt/sabitle) ve iş kuyruğu (öncelik, bekleme nedeni, iptal). Yerel model çağrıları ve medya işleri ortak zamanlayıcıdan geçer: VRAM hedefi, eşzamanlı model/medya sınırı, RAM hedefi, Ollama paralel istek sınırı; yer açmak için yalnızca **boştaki** modeller boşaltılır, **aktif görevi olan model boşaltılmaz**, çalışan görev sonlandırılmaz. Ayarlar → Kaynak yönetimi. Ayrıntı: [CODEPARTNER_PHASE_10_7_REPORT.md](CODEPARTNER_PHASE_10_7_REPORT.md).
>
> **Aşama 10.6 (birleşik çalışma modları):** Üst menüde **Manual / Intelligent / Free**. Manual: seçtiğiniz tek model tüm çağrılarda (analiz, planlama, alt ajanlar), otomatik geçiş yok. Intelligent: Merkezi Orchestrator + model yönlendirici görev başına model seçer, gerekçe ve maliyet kaydedilir. Free: yalnızca yerel modeller ve tüm fiyat alanları sağlayıcıdan $0 doğrulanmış modeller; **Free Mode güvenlik katmanı main süreçte her model/medya çağrısından, retry ve yedekten önce** çalışır, ücretli/fiyatı bilinmeyen çağrı başlatılmaz. Mod görev başında anlık görüntü alınır (çalışan görev etkilenmez); oturum/proje/genel tercih ve mod yeniden açılışta korunur. Ayrıntı: [CODEPARTNER_PHASE_10_6_REPORT.md](CODEPARTNER_PHASE_10_6_REPORT.md).
>
> **Durum (0.2.1):** Aşama 0–9.7 tamamlandı; 0.2.1 ekleri: oturum dallandırma (tamamı veya bir yanıttan), sabitleme ve arşiv, Hesap kullanımı paneli (OpenRouter kullanımı/limiti, Claude abonelik kotası), dile duyarlı token tahmini (Türkçe). Aşama 9.7 (üretim sertleştirmesi): Claude Agent'ın tüm dosya/terminal/Git işlemleri CodePartner MCP izin köprüsünden ve izin motorundan geçer; değişiklikler SHA-256 özetleriyle, komutlar çıkış koduyla günlüklenir; Claude aboneliği ve API anahtarı ayrı seçeneklerdir (abonelik yalnızca uygunluk kontrolüyle); yeni installer kurulum/yükseltme/kaldırma testinden geçti. Gerçek sağlayıcı testleri: OpenRouter, prompt önbelleği ve Claude Code (abonelik) PASS; Anthropic API anahtarı yolu NOT TESTED: [CODEPARTNER_PHASE_9_7_REPORT.md](CODEPARTNER_PHASE_9_7_REPORT.md).
>
> Aşama 0–9.6: Aşama 9: Ajan Yönetim Merkezi (canlı ajan durumu, hiyerarşi, olaylar), token/maliyet motoru ve bütçeler, Model Performansı ve kontrollü benchmark, Claude Agent arka ucu (resmi Claude Code CLI, yalnızca Anthropic API anahtarıyla; abonelik modu kapalı), sağlayıcı prompt önbelleği, yerel bağlam ve yanıt önbelleği, akıllı model yönlendirici, birleşik maliyet panosu. Aşama 9 özellikleri sahte sağlayıcıyla test edildi; gerçek sağlayıcı doğrulaması için bkz. [CODEPARTNER_PHASE_9_REPORT.md](CODEPARTNER_PHASE_9_REPORT.md).
>
> Aşama 0–8 özeti: Aşama 2'deki uygulama içinden model indirme/silme yapılmadı. Ajan proje dosyalarını okur, oluşturur, düzenler; terminal ve Git komutları çalıştırır; isteğe bağlı olarak tarayıcıyı (Playwright) ve Windows uygulamalarını (UI Automation) kullanır. Büyük görevleri alt ajanlara bölebilir, proje hafızası tutar, uzun konuşmaları özetler ve MCP araçlarını kullanır. Tüm ajan akışları sahte model sunucusuyla, paketlenmiş ve kurulmuş uygulamada uçtan uca test edildi. **Gerçek Gemma 4 ile ajan testi henüz yapılmadı** (bkz. [Canlı model testi](#canlı-model-testi)).

## Kurulum (kullanıcı)
1. `release/CodePartner-Setup-0.2.1.exe` dosyasını çalıştırın (0.1.0 veya 0.2.0 üzerine kurulursa veriler ve ayarlar korunarak yükseltilir). Kurulum kullanıcı başınadır (yönetici izni gerekmez); klasör seçilebilir; masaüstü ve Başlat menüsü kısayolu oluşturulur.
2. Installer imzalı değildir; Windows SmartScreen "Bilinmeyen yayımcı" uyarısı gösterebilir → **Ek bilgi → Yine de çalıştır**.
3. Kaldırma: **Ayarlar → Uygulamalar → CodePartner → Kaldır**. Oturumlar, ayarlar ve şifreli anahtarlar `%APPDATA%\CodePartner` altında kalır; tamamen silmek için bu klasörü elle silin.

### Model kurulumu
CodePartner model indirmez; bir model motoru gerekir:
- **Ollama:** [ollama.com](https://ollama.com) → `ollama pull gemma4:12b` (≈8 GB). Varsayılan adres `http://localhost:11434`.
- **LM Studio:** [lmstudio.ai](https://lmstudio.ai) → bir Gemma 4 modeli indirin → **Developer → Start Server** (veya `lms server start`). Varsayılan adres `http://localhost:1234/v1`.
- **OpenRouter (bulut):** Ayarlar → LLM sağlayıcıları → OpenRouter anahtarı. Yerel modelden buluta geçişte hangi verinin gönderileceği gösterilir ve onayınız istenir.

Uygulama açıldığında yerel motorları kendisi algılar; model seçici yalnızca gerçekten yüklü modelleri listeler.

### İlk kullanım
1. **Proje klasörü aç** → bir klasör seçin.
2. Model seçiciden modeli seçin, görevi yazın.
3. İzin modu (alt çubuk): **Onay iste** (her değişiklikte sorar) · **Otomatik** (proje içi okuma/yazma ve güvenli komutlar onaysız; silme ve diğer komutlar sorar) · **İzinleri atla** (açık onayla etkinleşir; korunan işlemler yine engellidir).
4. Değişiklikler sağ panelde diff olarak görünür; tek tek veya oturumun tamamı geri alınabilir. Git depolarında ilk değişiklikten önce otomatik checkpoint alınır.

## Geliştirme
Gereksinimler: Windows 11 x64, Node.js ≥ 22.12 (geliştirme Node 24 ile yapıldı).
```bash
npm install
npm run dev          # geliştirme (HMR)
npm run build        # üretim derlemesi → out/
npm start            # derlenmiş uygulamayı aç
npm run dist         # NSIS installer → release/CodePartner-Setup-<sürüm>.exe
npm run dist:dir     # yalnızca paketlenmiş klasör → release/win-unpacked/
```
npm 11, yükleme betiklerini yalnızca `package.json → allowScripts` içindeki paketler için çalıştırır. node-pty'nin N-API prebuild'leri kullanılır; Visual Studio derleme araçları gerekmez (`npmRebuild: false`). Paketleme yapılandırması: [electron-builder.yml](electron-builder.yml).

## Testler
```bash
npm run typecheck          # main/preload, renderer ve e2e için TypeScript
npm test                   # Vitest birim/entegrasyon testleri (483 test, 37 dosya)
npm run build && npm run test:e2e        # gerçek Electron penceresiyle uçtan uca test (53 adım)
npx vitest run -c vitest.live.config.mts tests/live/free-mode.live.test.ts   # Free Mode, gerçek OpenRouter kataloğu (anahtarsız, $0); CP_LIVE_OLLAMA=1 → gerçek Ollama
npm run isolated -- node tests/e2e/upgrade.e2e.mts --old <eski-setup.exe>   # kurulum/yükseltme/kaldırma (9 adım; yeni installer package.json sürümünden)
npm run test:real -- openrouter --model <model> --max-usd 0.02   # gerçek sağlayıcı testleri (anahtar uygulamanın şifreli deposundan; --grep ile tek madde)
npm run isolated -- node tests/e2e/release.e2e.mts --old <eski-setup.exe>   # sürüm installer yaşam döngüsü (kurulum, paket kaynağı, kurulu exe E2E, kaldırma/yeniden kurulum, yükseltme)
npm run dist:dir && npm run test:e2e:packaged   # aynı E2E, paketlenmiş CodePartner.exe ile
npm run test:live          # gerçek yerel modelle canlı test (Ollama/LM Studio çalışıyorsa)
npm run test:validate      # gerçek modelle tam doğrulama — LM Studio (varsayılan)
npm run test:validate -- --provider ollama --model gemma4:12b   # aynı doğrulama Ollama ile
```
- **Birim/entegrasyon:** yol güvenliği, kalıcılık, sağlayıcılar, araçlar, izin motoru, geri alma, checkpoint, ajan döngüsü, terminal (node-pty), gerçek WinForms test uygulamasında UI Automation, gerçek Edge'de Playwright, alt ajanlar, hafıza, sıkıştırma, gerçek stdio MCP sunucusu.
- **E2E:** ayrı geçici veri klasörü (`CODEPARTNER_USER_DATA`) ve sahte OpenAI uyumlu sunucu kullanır, gerçek verinize dokunmaz. Ekran görüntüleri `tests/e2e/screenshots/`. Herhangi bir exe'yi test etmek için `CP_E2E_EXE=<yol>`.
- **Installer doğrulaması (0.2.1):** 0.1.0 → 0.2.1 (migration 5→10) ve 0.2.0 → 0.2.1 (9→10): kur → veri oluştur → üzerine kur → ayarlar/şifreli anahtar/veriler korunur, eski oturum dallandırılır/sabitlenir/arşivlenir → kapat/aç → sessiz kaldır: ikisi de 9/9. Kurulu 0.2.1 exe'de tam E2E 32/32 (sonuçlar 9.7 raporunda).
- **Installer doğrulaması (0.1.0):** `CodePartner-Setup-0.1.0.exe /S /D=<klasör>` ile sessiz kurulum → kurulu exe üzerinde E2E 23/23 → sessiz kaldırma (dosyalar, kısayollar ve kayıt defteri girdisi temizlendi).

### Görünmeyen masaüstünde çalıştırma
Pencere açan testler (E2E, UI Automation, Playwright/Edge) ekranınızda pencere açar ve odak çalar. Bunları ayrı, görünmeyen bir Windows masaüstünde (`WinSta0\CodePartnerTest`) çalıştırmak için:
```bash
npm run isolated -- npx vitest run
npm run isolated -- npm run test:e2e
npm run isolated -- npm run test:e2e:packaged
```
Çıktı bu terminale aktarılır, çıkış kodu korunur. Komutun tüm süreç ağacı bir Job Object'e bağlıdır: Ctrl+C veya çalıştırıcının kapanması görünmeyen masaüstünde süreç bırakmaz. O masaüstünde klavye/fare olayı (SendInput) çalışmaz; testler UI Automation desenlerini kullandığı için etkilenmez. Pencere ekran görüntüleri `PrintWindow` ile alındığından orada da çalışır.

### Canlı model testi
`npm run test:live`, çalışan Ollama veya LM Studio'yu algılar ve adında "gemma" geçen modeli (yoksa ilk modeli) kullanır. İki şeyi kontrol eder: model cevap veriyor mu (kabul testi 2) ve `read_file` aracıyla proje dosyasını okuyup içeriğini aktarabiliyor mu (kabul testi 3). Motor çalışmıyorsa testler atlanır ve nedeni yazılır. Seçenekler: `CP_LIVE_MODEL=gemma4:12b`, `CP_LIVE_OLLAMA_URL`, `CP_LIVE_LMSTUDIO_URL`.

Gerçek model doğrulama raporu: [CODEPARTNER_REAL_MODEL_VALIDATION.md](CODEPARTNER_REAL_MODEL_VALIDATION.md). Son durum: LM Studio kurulumu bozuk, Ollama kurulu değil; gerçek model testleri yapılamadı.

## Özellikler
| Özellik | Durum |
|---|---|
| Proje klasörü açma, sabitleme, son projeler; oturumlar yeniden başlatmada korunur | ✅ |
| Ollama / LM Studio algılama, model listesi ve yetenekleri (API'den), streaming, düşünce akışı, durdurma | ✅ (sahte sunucuyla test edildi) |
| OpenRouter: dinamik katalog, ücretsiz/araç/görsel filtreleri, fiyat, `openrouter/free`, maliyet; özel OpenAI uyumlu sağlayıcılar | ✅ |
| API anahtarları DPAPI (`safeStorage`) ile şifreli; buluta geçişte gizlilik onayı | ✅ |
| Agent Runtime: çok adımlı görev, plan, iptal, duraklat/sürdür, adım sınırı, görev sırasında yönlendirme; native tool calling + metin protokolü | ✅ |
| Dosya, terminal ve Git araçları; Monaco editör ve diff editörü | ✅ |
| İzin modları ve kuralları, izinli/yasaklı dizinler, korunan işlemler, işlem geçmişi | ✅ |
| Değişiklik günlüğü, geri alma, otomatik ve elle Git checkpoint | ✅ |
| Gerçek terminal paneli (PowerShell / PowerShell 7 / CMD / WSL) | ✅ |
| Bilgisayar kontrolü: Playwright (Edge/Chrome, ayrı profil) + Windows UI Automation, ekran görüntüsü → vision, acil durdurma **Ctrl+Alt+Q** | ✅ (varsayılan kapalı) |
| Alt ajanlar (araştırma / kod / test / inceleme), dosya kilidiyle çakışma kontrolü | ✅ (sahte modelle) |
| Proje hafızası, otomatik ve elle bağlam sıkıştırma, ilgili dosya önerisi | ✅ |
| MCP sunucuları (stdio / HTTP), şifreli sırlar, izin motoru entegrasyonu | ✅ |
| Windows NSIS installer | ✅ 0.4.0 (Aşama 10.1–10.5 dahil; 0.3.0 → 0.4.0 yükseltme 9/9, kurulu exe'de E2E 40/40, sessiz kaldırma temiz; imzasız, otomatik güncelleme yok) |
| Akıllı model yönlendirici ve uzman model seçimi (Aşama 10.5): kaynak etiketli yetenek kaydı, görev başına model, bütçe, sabitleme, kurallı yedek, karar kaydı | ✅ (mock + gerçek Ollama; gerçek OpenRouter çağrısı kullanıcı anahtarıyla) |
| Birleşik çalışma modları (Aşama 10.6): Manual / Intelligent / Free, kapsam (oturum → proje → genel), backend Free Mode güvenlik katmanı (fiyat + tüm uç noktalar + adres; retry/yedek dahil), ücretsiz katalog, mod bazında maliyet | ✅ (mock + gerçek OpenRouter kataloğu/uç nokta fiyatları; gerçek ücretsiz sohbet ve gerçek Ollama Free görevi NOT TESTED — rapor) |
| **Ajan Yönetim Merkezi** (kenar çubuğu → Ajanlar): canlı ajan listesi, gerçek olaylardan durumlar, hiyerarşi, detay, Pause/Resume/Cancel/Retry | ✅ (sahte modelle) |
| Token Usage Engine + Cost Calculation Engine (sağlayıcı maliyeti öncelikli, fiyat anlık görüntüsü, yerel $0, usage yoksa tahmin yok) | ✅ (sahte sağlayıcıyla) |
| Bütçeler (oturum/proje/ajan/günlük; uyarı, aşımda onay) | ✅ |
| Model Performansı + kontrollü benchmark | ✅ (gerçek kayıtlardan; sahte modelle test) |
| Claude Agent arka ucu (resmi Claude Code CLI, API anahtarı; abonelik kapalı) | 🟡 CLI algılama gerçek CLI ile; görev çalıştırma sahte CLI ile — gerçek görev API anahtarı bekliyor |
| Prompt önbelleği (Anthropic/Gemini/OpenAI belgelenmiş yöntemleri, session_id), yerel bağlam ve yanıt önbelleği | ✅ (sahte sağlayıcıyla; gerçek önbellek isabeti doğrulanmadı) |
| Akıllı model yönlendirici (Manuel/Öneri/Otomatik; yerelden buluta otomatik geçiş yok) | ✅ |
| Birleşik maliyet panosu | ✅ |
| Yerel model yöneticisi: GPU/VRAM izleme, Ollama modeli indirme (ilerlemeli), belleğe yükleme/boşaltma, adı yazılarak silme | ✅ (Aşama 10.1; Ollama işlemleri sahte sunucuyla, GPU okuma gerçek) |
| Yerel görsel üretimi: ComfyUI + Z-Image Turbo (Apache-2.0), uygulama içi doğrulamalı kurulum, ajan aracı `generate_image`, VRAM yetmezse yerel LLM'i boşaltma | ✅ (Aşama 10.2; gerçek GPU ile doğrulandı) |
| Anlatımlı video: sahneler → yerel görsel + Türkçe ses + altyazı + kamera hareketi → MP4 (16:9/9:16/1:1), ajan aracı `create_video`, sahne düzenleyici | ✅ (Aşama 10.3; gerçek modeller ve FFmpeg ile doğrulandı) |
| Türkçe ses (yerel TTS): EMA Lightning ve Ahenk Cep (duygu stilleri), sohbette "Sesli oku" ve otomatik okuma, ajan aracı `text_to_speech`, önizleme, uygulama içi kurulum | ✅ (Aşama 10.1; gerçek modellerle doğrulandı) |
| Creative Studio ve yaratıcı yetenek kaydı (Aşama 10.8): keşif, bağımlılık/lisans/maliyet, sağlık kontrolü, mg-styles-15 ve Lemo-Opuscar ile koddan kare/MP4, Z-Image, kompozisyon analizi; yönlendirme (Manual/Intelligent/Free), kaynak kapısı, iptal | ✅ (gerçek: donanım GPU ile kare/video/iptal, Z-Image, gemma4:12b ile analiz ve uçtan uca tasarım — 11/11; ayrıntı raporda) |
| Açık tema | ⬜ yalnızca koyu tema |

## Kabul testleri
| # | Senaryo | Durum |
|---|---|---|
| 1 | Uygulama açılır, proje klasörü seçilir | ✅ e2e (geliştirme, paketli ve kurulu exe) |
| 2 | Yerel Gemma modeli cevap verir | 🟡 Akış sahte Ollama sunucusuyla doğrulandı. Gerçek modelle `npm run test:live` hazır, ama bu makinede LM Studio sunucusu açık değildi ve diskteki tek model (Gemma 4 31B, 16.5 GB) mevcut boş bellek için büyük olduğundan çalıştırılmadı |
| 3 | Model proje dosyalarını okur | ✅ birim + e2e (sahte model); gerçek model için `test:live` |
| 4 | Yeni dosya oluşturur | ✅ birim + e2e |
| 5 | Var olan dosyayı düzenler | ✅ birim + e2e |
| 6 | Değişikliklerin diff'i gösterilir | ✅ e2e (araç kartı + Monaco diff editörü) |
| 7 | Auto ve Bypass'ta normal proje işlemleri gereksiz izin istemeden yapılır | ✅ birim + e2e |
| 8 | Terminal komutu çalıştırılır, çıktı modele döner | ✅ birim + e2e |
| 9 | Hata alınca analiz edip yeniden dener | 🟡 Döngü senaryolu modelle doğrulandı; gerçek modelin muhakemesi denenmedi |
| 10 | OpenRouter modeline geçiş | ✅ birim + e2e (sahte OpenRouter); gerçek katalog uygulama içinden alındı |
| 11 | API anahtarı şifreli saklanır | ✅ birim + e2e (veri klasöründe düz metin anahtar aranır, bulunmaz) |
| 12 | Uzun çalışan terminal işlemi durdurulur | ✅ birim + e2e |
| 13 | Bilgisayar kontrolüyle test uygulamasında işlem | ✅ birim + e2e (WinForms test uygulaması + Edge'de sayfa okuma; paketli uygulamada da) |
| 14 | Yeniden başlatmada oturumlar korunur | ✅ birim + e2e |
| 15 | Bypass açıkken bile korunan işlemler engellenir | ✅ birim + e2e |

## Veri konumları
- `%APPDATA%\CodePartner\codepartner.db`: projeler, oturumlar, mesajlar, ayarlar, şifreli anahtarlar (SQLite).
- `backups\`: geri alma yedekleri · `attachments\`: ekran görüntüleri · `browser-profile\`: CodePartner tarayıcı profili (kişisel tarayıcınızdan ayrı).

## Güvenlik özeti
- Renderer: `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, sıkı CSP, dış gezinme engelli; paketli uygulamada geliştirme sunucusu adresi yok sayılır.
- IPC: kanal beyaz listesi, gönderen frame doğrulaması ve her çağrıda Zod şeması.
- Her araç çağrısı main process'teki izin motorundan geçer; model çıktısı, web sayfası ve MCP içeriği güvenilmeyen veridir.
- Yol doğrulama: realpath, junction/symlink kaçışı, `..`, UNC/cihaz yolları, ADS, hassas dosyalar (`.env`, anahtarlar).
- Sırlar: `safeStorage` (DPAPI); şifreleme yoksa kaydedilmez; modele gönderilmez, loglarda maskelenir.

Ayrıntılar: [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md)

## Bilinen sınırlamalar
- Gerçek Gemma 4 12B (Ollama) ile ajan doğrulaması: 15 PASS / 0 FAIL / 3 NOT TESTED; hız ölçümleri GPU paylaşıldığı için temsili değil ([CODEPARTNER_REAL_MODEL_VALIDATION.md](CODEPARTNER_REAL_MODEL_VALIDATION.md)).
- Türkçe ses CPU'da çalışır; Ahenk Cep ağırlıkları CC BY 4.0 (yayımlanan seslerde atıf gerekir). Ayrıntı: [CODEPARTNER_PHASE_10_1_REPORT.md](CODEPARTNER_PHASE_10_1_REPORT.md).
- 1.0.0'da gerçek sağlayıcılarla doğrulandı: Ollama, OpenRouter, Anthropic API, Claude Code (API anahtarı modu). Claude Code abonelik modu bu bilgisayarda kapalı (kullanıcı kararı); LM Studio gerçek ortamda test edilmedi.
- Kararsız küçük bulut modelleri bir görevde bağlam sınırına ulaşabilir (kontrollü hata); bulut modellerde oturum/proje bütçesi tanımlayın.
- Claude Agent'ın kendi araçlarıyla yaptığı düzenlemeler CodePartner değişiklik günlüğünde görünmez (Git checkpoint ile geri alınır); Bash verilmez.
- Ollama'nın OpenAI uyumlu uç noktası `num_ctx` almaz; Ollama'nın varsayılan bağlamı küçükse uzun araç tanımları kırpılabilir.
- Komut sınıflandırıcı desen tabanlı bir güvenlik ağıdır, kum havuzu değildir.
- Installer kod imzalı değildir; otomatik güncelleme yoktur.
- Free Mode terminal komutlarının (ör. `curl` ile ücretli bir API'ye istek) maliyetini denetleyemez; bunlar yalnızca izin motorundan geçer. MCP araçları Free Mode'da varsayılan kapalıdır.
- Daha fazlası: [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md#bilinen-sınırlamalar--sonraki-adımlar)

## Dokümanlar
[PRD](docs/CODEPARTNER_PRD.md) · [Mimari](docs/ARCHITECTURE.md) · [Yol haritası](docs/DEVELOPMENT_ROADMAP.md) · [Güvenlik](docs/SECURITY_MODEL.md) · [Veritabanı](docs/DATABASE_SCHEMA.md) · [Sağlayıcılar](docs/PROVIDER_ARCHITECTURE.md) · [Araçlar](docs/TOOL_REGISTRY.md)
