# CodePartner 1.0.0 — Son Test Raporu

Tarih: 2026-11-16 · Donanım: RTX 4070 Ti 12 GB, i7-13700K, 64 GB RAM, Windows 11 Pro · Modeller: gemma4:12b (Ollama), Z-Image Turbo (ComfyUI 0.45.4), EMA Lightning 1.1.2 + Ahenk Cep (CPU), Claude Opus 5.5 (Anthropic API / Claude Code 2.1.291), OpenRouter (canlı katalog, 460+ model).

İşaretler: **PASS** · **FAIL** · **NOT TESTED** · **BLOCKED**. **(gerçek)** = gerçek model/servis/donanım/kurulum; **(mock)** = sahte sunucu, betiklenmiş model veya sahte dosya sistemi. Mock ile geçen hiçbir test gerçek entegrasyon PASS'i olarak sayılmadı. Hiçbir test atlanmadı, gevşetilmedi; değişen test düzenekleri §5'te gerekçesiyle.

Pencere açan tüm testler görünmeyen masaüstünde (`npm run isolated -- …`), bildirimler kapalı (`CODEPARTNER_DISABLE_NOTIFICATIONS=1`) çalıştırıldı. Unreal/Blender kapalıydı; GPU testleri başlarken VRAM 1.2–1.7 GB idi.

## 1. 24 test grubu
| # | Grup | Sonuç | Gerçek / mock | Kanıt |
|---|---|---|---|---|
| 1 | Unit | **PASS 483/483** (37 dosya) | mock | `npm run isolated -- npx vitest run`; önceki 477 + 6 yeni |
| 2 | Integration | **PASS** (1. ile aynı paket) | mock + gerçek süreç | Gerçek SQLite, gerçek alt süreçler (node-pty, WinForms UIA, Edge/Playwright, stdio MCP), gerçek HTTP sahte sunucuları |
| 3 | IPC | **PASS** | mock + E2E | Gönderen doğrulaması, zod şemaları; E2E'de yetkisiz/geçersiz IPC ret adımları |
| 4 | Renderer | **PASS 53/53** | gerçek uygulama (sahte LLM sunucusu) | E2E kaynaktan + kurulu exe |
| 5 | Provider | **PASS** | gerçek + mock | Ollama, OpenRouter, Anthropic gerçek (§2); akış zaman aşımları gerçek HTTP sunucusuyla 4 yeni test |
| 6 | Gerçek model | **PASS** | gerçek | gemma4:12b (Orchestrator, Free F4, vision C9, uçtan uca tasarım C10), Claude Opus 5.5, OpenRouter Llama 3.1 8B |
| 7 | Orchestrator | **10 PASS, 2 NOT TESTED** (gerçek); 12/12 PASS (mock) | gerçek gemma4:12b | §2.1 |
| 8 | Router | **7 PASS, 1 NOT TESTED** (son tur, gerçek); 1 önceki tur FAIL | gerçek OpenRouter + Ollama | §2.2 |
| 9 | Agent görevi | **PASS** | gerçek | S1–S6 (gerçek görev, alt ajanlar), Claude Code `read_file` → `create_file`, C10 |
| 10 | Claude Code | **11 PASS, 1 BLOCKED** | gerçek (API anahtarı modu) | §2.3; abonelik modu kullanıcı tarafında kapalı |
| 11 | GPU / kaynak | **PASS 7/7** | gerçek | §3 |
| 12 | Ollama | **PASS** | gerçek | R1 (yetenekler sağlayıcıdan), S-testleri, F4 |
| 13 | ComfyUI | **PASS** | gerçek | Görsel 3/3, creative C8, E2E görsel adımı |
| 14 | Görsel | **PASS** | gerçek | 1024², 20.5 sn soğuk; belirlenimci seed |
| 15 | TTS | **PASS 4/4** | gerçek (CPU) | EMA soğuk/sıcak, Ahenk Cep duygu stilleri, geçersiz istek reddi |
| 16 | Video | **PASS 3/3** + E2E | gerçek FFmpeg 9.0.2 | 16:9 (1920×1080, 13.7 sn, 3 sahne, AAC ses, SRT) ve 9:16 (1080×1920, üretilen görsellerle) |
| 17 | Free / Manual / Intelligent | **PASS** | gerçek + mock | §2.4 |
| 18 | Açılış / kapanış | **PASS** | gerçek | E2E iki açılış; kapanışta yaratıcı iş iptali (yeni test); tüm gerçek testlerden sonra artık süreç (python, ffmpeg, headless Chrome, CodePartner) **0** |
| 19 | Kalıcılık | **PASS** | gerçek | E2E yeniden açılış; kaldırma + yeniden kurulumda ayar/proje/oturum/hafıza korundu |
| 20 | Installer | **PASS 10/10** + kurulu exe E2E **53/53** | gerçek | §4 |
| 21 | Güncelleme | **PASS 9/9** (0.5.0 → 1.0.0) | gerçek | §4 |
| 22 | Regresyon | **PASS** | — | Tüm paket + E2E + 10.7/10.8 gerçek testlerinin tekrarı |
| 23 | Güvenlik | **PASS** | mock + kod incelemesi | `paths`, `permissions`, IPC, Free Mode guard testleri; `CODEPARTNER_SECURITY_REPORT.md` |
| 24 | Kararlılık | **PASS (kısmi kapsam)** | gerçek | 36 dk kesintisiz gerçek orchestrator turu; akış kopması/zaman aşımı/iptal testleri; GPU temiz bırakıldı. Saatlerce süren bellek/VRAM sızıntı ölçümü **NOT TESTED** |

## 2. Gerçek sağlayıcı ve mod testleri

### 2.1 Orchestrator (gemma4:12b, `tests/live/last-orchestrator.json`, 36 dk)
| # | Sonuç | Ayrıntı |
|---|---|---|
| S1 basit görev doğrudan | PASS | plan çağrısı yok, alt ajan 0 |
| S2 karmaşık görev → plan | PASS | 3 görev (research → review → research), 80 sn |
| S3 çoklu ajan | PASS | 3 alt ajan tamamlandı |
| S4 bağımlılıklar | PASS | T2/T3 bağımlılıklar bitince başladı |
| S5 sonuç aktarımı | PASS | 3/3 rapor sentezde |
| S6 birleştirme | PASS | tek nihai yanıt |
| S7 merkezi model değişimi | **NOT TESTED** (sağlayıcı) | Ayrı tur (`last-orchestrator-s7.json`): 2. görevin istekleri gerçekten yeni merkezi modele (`inclusionai/ling-3.2-flash:free`, $0) gitti, oturum modeli değişmedi; sağlayıcı **HTTP 429** (hız sınırı) döndü, görev tamamlanamadı. İlk turda test Manual modda çalıştığı için istekler oturum modelinde kaldı — bu, Manual'ın "model sessizce değişmez" kuralının gerçek kanıtıdır (§5) |
| S8 token/maliyet kayıtları | PASS | 8 kayıt, merkezi 7664 + alt ajan 9982 = 17646 tk, $0 |
| S9 alt ajan iptali | NOT TESTED | Model bu turda işi alt ajana vermedi (mod=direct); mock'ta PASS |
| S10 plan onayı | **PASS** | 10.5.1'de kararsız FAIL'di ("aborted due to timeout" = A1 hatası). Düzeltmeden sonra PASS |
| S11 izin motoru | PASS | 3 alt ajan yazma denemesi → 3 ret, dosya oluşmadı |
| S12 bağlam sınırı | PASS | ~553k token görev → model çağrısı 0, kontrollü hata |

### 2.2 Model Router (`tests/live/phase97/results/router.json` ve `router-full-run.json`, git dışı)
| # | Son tur | Ayrıntı |
|---|---|---|
| R1 gerçek yerel yetenek | PASS | gemma4:12b: tools/vision/reasoning/ses girişi sağlayıcıdan doğrulandı, bağlam 262144 |
| R2 gerçek katalog | PASS | 460 model, canlı fiyat |
| R3a/R3b orchestrator + görev kararları | PASS | 2 görev kararı, ajan bağlı 2/2, kullanım uyuşmazlığı 0 |
| R4 sabit rol | NOT TESTED | Gerçek model sabit role düşen plan üretmedi; mock'ta PASS |
| R5a hesap politikası engeli | PASS | `liquid/lfm-3-1.7b:free` → gizlilik ayarı 404 → yeniden kararda dışlandı |
| R5b yanıt vermeyen model (yeni) | PASS | `inclusionai/ling-3.0-tiny` akışı başlatıp 180 sn veri göndermedi → "Akış koptu (akış zaman aşımı)" → yeniden kararda "Kullanılamıyor: Model yanıt vermedi; 15 dk otomatik seçilmez" |
| R5 gerçek çağrı + karar kaydı + maliyet | **PASS** | `meta-llama/llama-3.1-8b-instruct`: 3 çağrı, durum completed, karar kaynağı pinned, gerçek maliyet $0.002061 = usage_records |

**Dürüst kayıt:** R5 bugün 4 kez çalıştı (UTC). 12:54 **FAIL**: seçilen `ling-3.0-tiny` 180 sn veri göndermedi; yönlendirici o sırada yanıt vermeyen modeli hatırlamıyordu → düzeltme S3 (yanıt vermeyen bulut model 15 dk seçilmez) ve R5b eklendi. 12:59 R5 **PASS** (R5b, gerekçe metnindeki regex yazım hatası ve 12 adaylık gösterim sınırı yüzünden FAIL; ikisi düzeltildi). 13:19 tam paket: R5b PASS, R5 **FAIL** — Llama 3.1 8B aynı basit görevde 7 çağrı yaptı, bağlam 234k tokene ulaştı (model sınırı 131k), sağlayıcı HTTP 400 döndü; uygulama kontrollü `CONTEXT_LIMIT` hatası verdi, maliyet $0.0105. Son tur: R5a, R5b, R5 **PASS**. Küçük modelin davranışı belirlenimci değil (bkz. güvenlik raporu K5).

### 2.3 Claude Code ve Anthropic API
| Test | Sonuç | Ayrıntı |
|---|---|---|
| Anthropic API (Opus 5.5): bağlantı, kullanım metrikleri, önbellek yazma/okuma, tasarruf | **PASS 5/5** (gerçek) | 4005 token önbelleğe yazıldı ve 2. istekte okundu; $0.022058 |
| Claude Code kurulum, imza (Authenticode: Anthropic, PBC), giriş durumu | PASS (gerçek) | CLI 2.1.291; token okunmadı |
| Claude Code görev (API anahtarı modu, Intelligent) | PASS (gerçek) | model claude-opus-5-5; `read_file` + `create_file` köprüden, izin motorundan geçti; `NOTES.md` oluştu, değişiklik günlüğünde SHA-256 |
| Akış olayları, işlem kaydı, kullanım | PASS (gerçek) | 10 olay türü; giriş 12623 / çıkış 420 / önbellek 8269+4346; $0.0318 |
| İptal | PASS (gerçek) | CLI süreç ağacı sonlandı, durum cancelled |
| Abonelik modu | **BLOCKED** | Kullanıcının CLI'ı Max aboneliğiyle girişli; CodePartner'da abonelik modu, beyanlar ve dataAck kullanıcı tarafından kapalı. Değiştirilmedi |
| Abonelik / API ayrımı | PASS (kod + test) | Abonelikte kimlik bilgisi verilmez, `ANTHROPIC_*`/`CLAUDE_*` ortamı temizlenir; API modunda `--bare` + yalnızca DPAPI anahtarı |

### 2.4 Çalışma modları
| Mod | Sonuç | Kanıt |
|---|---|---|
| Manual: model sessizce değişmez | **PASS** (mock 15/15 + gerçek) | Gerçek: S7 ilk turunda merkezi model ayarı OpenRouter modeli olduğu hâlde Manual'da tüm istekler oturum modeli gemma4:12b'ye gitti; Claude Code Manual'da çalıştırılmadı (ürün kuralı) |
| Intelligent: izlenebilir seçim | **PASS** (gerçek) | R3/R5: her karar kaydında kaynak, gerekçe, alternatifler, tahmin/gerçek token ve maliyet; R5a/R5b dışlama gerekçeleri |
| Free: ücretli/fiyatı bilinmeyen backend'de engellenir | **PASS** (gerçek F1–F4, mock 15 senaryo) | F1: 468 model; yönlendirici modeller (`openrouter/auto` …) reddedildi; adı `:free` olup fiyatı $0 olmayan 0. F2: $0 modeller tüm uç noktalarıyla doğrulandı. F3: ücretli oturum modeli yerine $0 model. F4: gerçek Ollama, 1 çağrı, **$0**, yerel |
| Free: ücretli fallback yok | PASS (mock) | Yedek ve retry aynı kapıdan geçer; bozuk seçim kancasında bile çağrı noktası engelledi |
| Free: API maliyeti 0, yerel donanım maliyeti ayrı | PASS | Kullanım kayıtlarında `locality: local`, `costUsd: 0`; kaynak paneli GPU/VRAM/süreyi ayrı gösterir |
| F5 gerçek ücretsiz OpenRouter sohbeti | **NOT TESTED** | Test hiç yazılmamış (yer tutucu); ücretsiz bulut modeline veri gönderimi kullanıcı onayı gerektirir (onay yalnızca 3 ücretli test içindi). Hesap gizlilik ayarı çoğu ücretsiz modeli engelliyor (R5a) |

## 3. Donanım, GPU ve medya (gerçek)
| Test | Sonuç | Ayrıntı |
|---|---|---|
| Kaynak yöneticisi (10.7) | PASS 7/7 | nvidia-smi ölçümü (RTX 4070 Ti, 12282 MB), gemma4:12b tahmini 8634 MB ("Sığar"), yükleme/boşaltma, aktif görev modelini boşaltmama, ComfyUI |
| Creative (10.8) | PASS 11/11 | mg-styles kare/MP4, Lemo kare/MP4, donanım WebGL, gerçek iptal (6.3 sn, artık süreç 0), derin sağlık, Z-Image (GPU 991 → 8520 MB, 21.7 sn), gemma4 vision, gerçek modelle uçtan uca tasarım |
| Görsel | PASS 3/3 | soğuk 1024² 20.5 sn, sıcak daha hızlı, aynı seed = aynı görsel |
| TTS | PASS 4/4 | EMA RTF 0.16–0.19 (48 kHz WAV), Ahenk Cep 3 stil, hatalı istekte süreç ayakta |
| Video | PASS 3/3 | 16:9 hazır görsellerle 6.2 sn'de; 9:16 Z-Image görselleriyle 28.9 sn'de; ses AAC 48 kHz, SRT altyazı |
| E2E gerçek ComfyUI adımları | PASS | Arayüzden gerçek Z-Image görseli ve gerçek görsel + Türkçe ses + FFmpeg video (önceki 3 sürümde NOT TESTED) |

## 4. Kurulum ve güncelleme (`tests/e2e/release.e2e.mts`)
Kurulum dosyası: `C:\Users\oztur\Desktop\codepartner\release\CodePartner-Setup-1.0.0.exe` · 128 254 132 bayt · SHA-256 `CD95CFE7DD69D389589A4A9AA9796463487343A9B192CE1F9590A2DDDBD161C7` · **imzasız** (`NotSigned`).

| Adım | Sonuç |
|---|---|
| Temiz kurulum (`/S /D=`): çıkış 0, 6–7 sn, kaldırma kaydı "CodePartner 1.0.0" | PASS |
| **Paket son kaynak kodunu içerir:** asar'daki 101 `out/` dosyası (main, preload, renderer) yerel derlemeyle SHA-256 birebir; `package.json` 1.0.0 | PASS (1. turda test kendi hatasıyla FAIL: `@electron/asar` Windows'ta ters eğik çizgili yol istiyor; düzeltilip aynı installer'la tekrarlandı) |
| Çalışma zamanı bağımlılıkları: `conpty.node`, `pty.node`, `OpenConsole.exe`, `winpty-agent.exe` asar dışında | PASS |
| Kurulu exe ile tam E2E | **PASS 53/53** (gerçek ComfyUI dahil) |
| İlk açılış + gerçek veri | PASS |
| Aynı sürüm üzerine kurulum (sağ tık menüsü korunur) | PASS |
| Kaldırma (exe, menü, kaldırma kaydı silinir; kullanıcı verisi kalır) | PASS |
| Yeniden kurulum + ilk açılış: ayar, proje, oturum, hafıza korunur | PASS |
| 0.5.0 → 1.0.0 yükseltme (şema 13 → 13; ayarlar, DPAPI anahtarı, proje, oturum, sohbet, hafıza, sağlayıcı bağlantısı, Ajan Merkezi) | **PASS 9/9** |
| Kullanıcının "CodePartner ile aç" kaydı: `reg export` → test → `reg import`, komut satırı karşılaştırması + ayrıca PowerShell ile bağımsız doğrulama | Birebir geri yüklendi |

## 5. Değişen test düzenekleri (beklenti gevşetilmedi)
| Test | Değişiklik | Gerekçe |
|---|---|---|
| `claude-code.live.test.ts` | `modes.default = 'intelligent'` | 10.6'dan beri Claude arka ucu yalnızca Intelligent'ta kullanılır; Manual'da görev Claude CLI'a hiç gitmiyordu (ilk tur: 5 FAIL, `backend native`). Tüm denetimler aynı |
| `orchestrator.live.test.ts` S7 | Intelligent modda; hesap politikası engeline `BLOCKED` | Merkezi model ayarı Intelligent'a ait (Manual'da bilinçli olarak yok sayılır) |
| `router.live.test.ts` | R5b eklendi; R5'e teşhis ayrıntısı; R5b dışlama denetimi kayıt girdisinden | Yeni yönlendirici davranışı; karar kaydı elenen adaylardan yalnızca 12'sini gösterir |
| `phase97/run.mjs` | Anthropic anahtarı DPAPI deposundan; `--grep` | Kullanıcıdan anahtar istenmez |
| `free-mode.live.test.ts` F4 | Bitişte yerel modeli boşaltır | GPU temiz bırakılır |

## 6. Maliyet
| Test | Harcama | Ölçüm |
|---|---|---|
| Anthropic API | $0.022058 | API yanıtındaki kullanım × fiyat |
| Claude Code (API anahtarı) | $0.031816 | CLI result mesajı (tahmini) |
| OpenRouter (R5 3 tur + R5b + S7) | $0.014856 | OpenRouter `/api/v1/key` kullanımı (sağlayıcı ölçümü; önce $0) |
| **Toplam** | **≈ $0.069** | Onaylanan sınır $0.50 |
Yerel testler (Ollama, ComfyUI, TTS, FFmpeg): API maliyeti $0.

## 7. Test edilmeyenler
- Saatlerce süren bellek/VRAM sızıntısı ölçümü (NOT TESTED).
- LM Studio: bu bilgisayarda çalışmıyor (NOT TESTED; mock PASS).
- Gerçek Windows bildirim görünümü (kullanıcının ekranına düşmemesi için kapalı; NOT TESTED).
- Kullanıcının `unreal-mcp` sunucusu (NOT TESTED; fikstür MCP sunucusuyla PASS).
- Orchestrator S9 ve Router R4 (gerçek model ilgili planı üretmedi).
