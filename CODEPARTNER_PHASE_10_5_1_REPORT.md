# CodePartner — Aşama 10.5.1 Raporu: Gerçek Ortam Doğrulaması ve Sürüm Hazırlığı

Tarih: 2026-11-16 · Dal: `main` · Temel: `b466e65` · Sürüm: **0.4.0**

Bu aşamada yeni özellik geliştirilmedi. Ürün kodunda değişiklik yok. Değişenler: sürüm numarası, bir canlı testin hata ayrıntısı (yalnızca teşhis amaçlı) ve dokümanlar.

İşaretler: **PASS**, **FAIL**, **NOT TESTED**, **BLOCKED**. Gerçek sağlayıcı testleri (§3) mock/sahte sağlayıcılı testlerden (§4) ayrı tabloda verildi.

## 1. OpenRouter kimlik bilgisi denetimi

Anahtar değeri hiçbir yerde gösterilmedi. Yalnızca uzunluk, önek ve biçim gibi zararsız özellikler denetlendi.

| Kaynak | Bulgu |
|---|---|
| Süreç ortamı `OPENROUTER_API_KEY` | Var, 9 karakter. `sk-or-` ile başlamıyor. Değer, örnek komutlardaki `<anahtar>` **yer tutucu metniyle birebir aynı**. Gerçek anahtar değil |
| Kullanıcı ortamı (`HKCU\Environment`, REG_SZ) | Süreç ortamındakiyle aynı değer (yer tutucu) |
| Sistem ortamı (`HKLM\…\Session Manager\Environment`) | Yok |
| `ANTHROPIC_API_KEY` (üç düzey) | Yok |
| Uygulama şifreli deposu (`%APPDATA%\CodePartner\codepartner.db`, `secrets` tablosu, DPAPI) | **Boş, 0 kayıt.** Diğer CodePartner veritabanlarında da (`%TEMP%\cp-dbg-*`) sır yok |
| Proje ve ayar dosyaları | `sk-or-v1-…` biçiminde anahtar yok |
| Uygulamanın kimlik çözümleyicisi (`src/main/providers/registry.ts`) | Anahtarı **yalnızca** şifreli depodan (`provider:openrouter`) okur. Uygulama kodu ortam değişkenini okumaz |
| Test düzeneği (`tests/live/phase97/run.mjs`) | Ortam değişkenini okur. Biçim bozuksa, yer tutucuysa veya `anahtar` içeriyorsa değeri siler ve anahtarı **gizli istemle** sorar. Girilen anahtar yalnızca o çalıştırmada kullanılır, hiçbir yere yazılmaz |

**Çelişkinin açıklaması (kanıtlı):**
- 9.7'deki ilk deneme (16:58) ortamdaki yer tutucu yüzünden 401 aldı. Bu, 9.7 raporunun OpenRouter bölümünde kayıtlı.
- Ardından `75792dd` (16:58, gizli istem) ve `3aff4ea` (17:00, bozuk anahtarın tanılanması) commit'leri geldi.
- Geçerli 9.7 OpenRouter sonucu (`results/openrouter.json`) **17:09:52 (+03)** tarihli, yani bu iki değişiklikten sonra yazılmış.

Sonuç: 9.7'de kullanılan anahtar, kullanıcının gizli isteme yapıştırdığı anahtardı. Ortam değişkeni baştan beri yer tutucu ve hiçbir zaman geçerli olmadı. Uygulamaya kaydedilmiş bir anahtar yok. Kullanıcı "anahtar kaydedilmişti" diye hatırlıyordu; bu, hiçbir kaynakta doğrulanmadı.

Bu aşamadaki etkin kaynak: kullanıcının kendi PowerShell penceresinde verdiği anahtar. Çalıştırıcı bunu süreç ortamından ya da gizli istemden aldı. Anahtar oturum dışında hiçbir yere kaydedilmedi, sonuç dosyasında da yok (`router.json` içinde `sk-or-` geçmiyor).

## 2. Bütçe sınırı denetimi (kodda, çalıştırmadan önce)

`tests/live/phase97/router.live.test.ts` R5:
1. Yönlendirici kararı `budget.limitUsd = MAX_USD/4` ile verilir. Bütçeyi aşacak model seçilmez, fiyatı bilinmeyen bulut modeli elenir.
2. **İstekten önce** `SpendGuard.reserve(worst)` çalışır. En kötü durum 3 merkezi çağrı × (12k giriş + 2k çıkış) × katalog fiyatı olarak hesaplanır. Maliyet hesaplanamazsa ya da bütçe aşılacaksa istek gönderilmez (BLOCKED).
3. Görev sırasında `orchestrator.taskBudgetUsd = MAX_USD/2` görev bütçesi uygulanır. `runtime.checkBudget` her model çağrısından ve alt ajan başlatılmadan önce harcamayı denetler; sınıra ulaşıldıysa durur.
4. R3 ve R4 yerel merkezi modelle çalışır. `autoCloudFor` yerel merkezde `[]` döner, yani bulut modelleri onaysız seçilmez ve ücretli istek olmaz.

Not: (3)'teki denetim "harcanan ≥ sınır" biçimindedir, çağrı başına rezervasyon yapmaz. Sınırın altında başlayan son çağrı sınırı en fazla bir çağrının maliyeti kadar aşabilir. $0.02 tavanı, (1) ve (2) sayesinde (en kötü durum ≤ $0.02) korunur.

## 3. Gerçek sağlayıcı testleri

### 3.1 Yönlendirici — `npm run test:real -- router --max-usd 0.02`

Kullanıcı kendi terminalinde çalıştırdı. Sonuç: `tests/live/phase97/results/router.json` (git dışı), 2026-11-16 00:51 (+03). Ollama 0.40.16 + `gemma4:12b`, OpenRouter (459 model). **Harcama $0.000000.**

| # | Senaryo | Sonuç | Ayrıntı |
|---|---|---|---|
| R1 | Gerçek yerel model kaydı (Ollama `/api/show`) | **PASS** | tools=yes (sağlayıcı doğruladı), vision, reasoning, ses girişi; bağlam 262144; kademe standard (~11.9B) |
| R2 | Gerçek OpenRouter kataloğunda model seçimi (dinamik fiyat, $0) | **PASS** | basit → `liquid/lfm-3-1.7b:free` (light); karmaşık → `nvidia/nemotron-3-ultra-550b-a55b:free` (strong); görsel → LLM seçilmez (yalnızca öneri); Fable/Opus/Sonnet 5.5 aileleri katalogda |
| R3a | Gerçek Gemma orchestrator: merkezi model kararı ve muhasebe | **PASS** | mod=delegate, durum=completed; merkezi 2 çağrı, 2268/2456 token |
| R3b | Görev başına karar, ajan bağlantısı, `usage_records` eşleşmesi | **PASS** | 2 görev (technical_research, code_review) → `gemma4:12b` [automatic], ikisi de completed, ajan bağlı 2/2, kullanım uyuşmazlığı 0. Aşama 10.5'teki FAIL (120 sn zaman aşımı) Unreal Editor kapalıyken tekrarlanmadı |
| R4 | Sabit model kayıtta yok → otomatik değişmez | **NOT TESTED** | Gerçek model sabitlenen role düşen bir plan üretmedi (mod=direct); istek gönderilmedi. Mock testte PASS |
| R5 | Gerçek OpenRouter çağrısı: yönlendirici seçimi, karar kaydı, maliyet | **FAIL** | Yönlendirici `liquid/lfm-3-1.7b:free` seçti. OpenRouter **HTTP 404** döndü: hesabın veri politikası ("Free model training violation (account settings)") ücretsiz modelin tek uç noktasını engelliyor. Çağrı 1, maliyet $0. Test merkezi modeli sabitlediği için (source=pinned) sağlayıcı yedeği devreye girmedi |

**R5 bulgusu (ürün sınırlaması, düzeltilmedi):** Yönlendirici, kullanıcının OpenRouter hesap ayarının engellediği modelleri (bu örnekte eğitim verisi izni gerektiren `:free` modeller) ayırt edemiyor ve onları seçebiliyor. Bu yüzden şu adımlar gerçek bulut sağlayıcısında doğrulanamadı: tool calling, streaming, token ve maliyet kaydının gerçek bir yanıtla karar kaydına eşlenmesi. Bu adımların OpenRouter tarafındaki gerçek doğrulaması 9.7'den geçerli (`openrouter.json`: streaming, token, maliyet, `usage_records`, tool calling, metadata PASS). Yönlendirici karar kaydının gerçek bulut yanıtıyla eşleşmesi ise bu aşamada **doğrulanamadı**. Önerilen düzeltme §8'de.

Alternatif değerlendirmesi: R2'de gerçek katalog üzerinde puanlama ve kademe seçimi PASS. R5'te kararın gerekçesi kaydedildi ("en yüksek puanı aldı (0.785)").

### 3.2 Gerçek Gemma Orchestrator — `npx vitest run -c vitest.live.config.mts tests/live/orchestrator.live.test.ts`

Komut test dosyasının başlığından alındı. Çalıştırma 2026-11-16 00:51–00:55, 244 sn. Sonuç: `tests/live/last-orchestrator.json`.

**Ortam:**
- İlk denetimde Unreal Editor açıktı (GPU kullanan süreç, VRAM 6.2/12.3 GB). Kapatılmadı, kullanıcıdan istendi; kullanıcı kapattıktan sonra VRAM 0.9/12.3 GB.
- Ollama 0.40.16 zaten çalışıyordu (`ollama serve`, varsayılan ayarlar); yeniden başlatılmadı.
- Ortamdaki yer tutucu anahtar boşuna OpenRouter'a gönderilmesin diye test `OPENROUTER_API_KEY` olmadan çalıştırıldı.
- Kullanıcının router testi bu testin ilk denemesiyle çakıştı; GPU paylaşılmasın diye ilk deneme durduruldu ve router testinden sonra baştan çalıştırıldı.

| # | Senaryo | Sonuç | Ayrıntı |
|---|---|---|---|
| S1 | Basit görevi merkezi model doğrudan tamamlar | **PASS** | mod=direct, plan çağrısı yok, alt ajan 0 |
| S2 | Karmaşık görevi planlama (merkezi model JSON planı) | **PASS** | 1 plan çağrısı; T1 research, T2 review←T1, T3 research←T1+T2; 57 sn |
| S3 | Alt ajan oluşturma | **PASS** | 3 alt ajan, hepsi completed |
| S4 | Bağımlılıklar | **PASS** | T2, T1 bitince başladı (32190 ms); T3, T1+T2 bitince başladı (39237 ms) |
| S5 | Alt ajan sonuçlarının merkezi modele aktarılması ve değerlendirilmesi | **PASS** | sentez isteği var; 3/3 rapor sentez girdisinde |
| S6 | Nihai sonuç (tek birleşik yanıt) | **PASS** | durum=completed |
| S7 | Merkezi model değişimi (yerel → ücretsiz bulut) | **NOT TESTED** | İkinci gerçek model yok (tek yerel model; geçerli OpenRouter anahtarı bu test sürecinde yoktu) |
| S8 | Token ve maliyet kayıtları (çift sayım yok) | **PASS** | 7 kayıt; merkezi 7558 tk, alt ajanlar 9194 tk, toplam 16752; $0 (yerel) |
| S9 | Alt ajan iptali | **PASS** | T1 iptal → cancelled; T2 ve T3 skipped |
| S10 | Plan onayı (bekle → reddet → alt ajan yok) | **FAIL (kararsız)** | Tam çalıştırmada plan aşamasına gelinmeden `failed` (mod=null). Teşhis ayrıntısı eklendikten sonra tek başına 9 kez çalıştırıldı: 8 PASS, 1 FAIL (`The operation was aborted due to timeout`). Kesin neden belirlenmedi (adaylar: 120 sn bağlantı zaman aşımı veya meşgul Ollama'da 5 sn'lik model bilgisi isteği). Sonuç gizlenmedi, beklenti gevşetilmedi |
| S11 | İzin motoru: Ask modunda alt ajan yazması onaysız yapılamaz | **PASS** | 2 yazma denemesi (code alt ajanları) → denied, denied; dosya oluşmadı. 10.4'te NOT TESTED'dı, bu kez gerçek model işi dağıttı |
| S12 | Bağlam sınırı | **PASS** | ~284k token görev → model çağrısı yapılmadan kontrollü hata |

**Özet (gerçek):** Yönlendirici 4 PASS, 1 FAIL, 1 NOT TESTED. Orchestrator 10 PASS, 1 FAIL (kararsız), 1 NOT TESTED. Toplam harcama $0.

## 4. Regresyon (mock / sahte sağlayıcılı ve yerel)

| Test | Sonuç |
|---|---|
| `npm run typecheck` (node, web, e2e) | **PASS** |
| Birim testleri `npx vitest run` | **PASS: 357/357** (28 dosya). İzin motoru, Agent Runtime, Orchestrator, yönlendirici, sağlayıcı entegrasyonu dahil. Not: çıktıda node-pty'nin `conpty_console_list_agent` bileşeninden `AttachConsole failed` yığın izi görünüyor. Bu, pty kapatılırken yardımcı süreçten gelen gürültü; test başarısızlığı değil |
| E2E (kaynaktan derleme, görünmeyen masaüstü, uygulama sesi kapalı) | **PASS: 40/40**. İkinci açılışta gerçek Türkçe ses, gerçek ComfyUI + Z-Image Turbo ve FFmpeg video adımları dahil |

## 5. Windows sürümü 0.4.0

**Sürüm politikası:** Yeni aşamalar küçük sürüm artışıyla yayımlanıyor (0.2.0 → 9.7, 0.3.0 → 10.1–10.4). Aşama 10.5 özellik eklediği için **0.3.0 → 0.4.0** (`package.json`, `package-lock.json`).

**Kurulum dosyası:**

| Özellik | Değer |
|---|---|
| Dosya | `release/CodePartner-Setup-0.4.0.exe` (git dışı) |
| Boyut | 128 180 236 bayt (≈122 MiB) |
| SHA-256 | `DAD527379406B654B0F7981745088A8DC4C1AB6EE42291D3B585FE1D1832320D` |
| Kod imzası | **Yok.** electron-builder "no code signing certificate configured"; `Get-AuthenticodeSignature` → `NotSigned`. SmartScreen uyarısı beklenir |
| Otomatik güncelleme | **Yok.** `latest.yml` üretilmiyor ve kodda `electron-updater` / `autoUpdater` yok. Güncelleme, yeni kurulum dosyasının üzerine kurulmasıyla yapılır |

**Kurulum testleri** (hepsi görünmeyen masaüstünde, NSIS argümanları node `spawnSync` ile doğrudan verildi):

| Test | Sonuç | Ayrıntı |
|---|---|---|
| Temiz kurulum | **PASS** | Öncesinde kısayol ve kaldırma kaydı yok. `/S /D=<geçici klasör>` → çıkış 0, 6 sn. Kaldırma kaydında `DisplayName` = "CodePartner 0.4.0", `DisplayVersion` = 0.4.0 |
| 0.3.0 → 0.4.0 yükseltme (`upgrade.e2e.mts --old release/CodePartner-Setup-0.3.0.exe`) | **PASS: 9/9** | Şema 11 → 12 migration; eski ayarlar, DPAPI şifreli anahtar, proje, oturum, sohbet geçmişi ve hafıza korunur; şifreli OpenRouter anahtarı yükseltmeden sonra çözülür; Ajan Yönetim Merkezi ve paneller açılır; yeniden açılışta veriler korunur; kaldırmada kullanıcı verisi kalır |
| Kurulu exe'de tam E2E (`CP_E2E_EXE=<geçici klasör>\CodePartner.exe node tests/e2e/smoke.e2e.mts`) | **PASS: 40/40** | İzinler ve bypass, OpenRouter (sahte sunucu), Ajan Yönetim Merkezi, Orchestrator (10.4), uzman model seçimi (10.5), yerel model yöneticisi; ikinci açılışta **gerçek ComfyUI** + Z-Image Turbo görsel, gerçek Türkçe ses ve FFmpeg video |
| Sessiz kaldırma | **PASS** | Çıkış 0; exe, kaldırma kaydı, masaüstü ve Başlat menüsü kısayolları silindi. NSIS kaldırıcısı işini arka planda birkaç saniyede bitiriyor; hemen bakıldığında kısayollar ve kayıt henüz duruyordu, 5 sn sonra temizdi |
| Kurulu exe'de gerçek Ollama bağlantısı | **NOT TESTED** | E2E ve yükseltme testi sahte Ollama sunucusu kullanıyor. Gerçek Ollama bağlantısı kaynaktan çalışan gerçek testlerde (R1, R3, S1–S12) PASS |

Kurulum sırasında masaüstüne ve Başlat menüsüne **geçici kısayol** eklendi (`createDesktopShortcut`/`createStartMenuShortcut`), kaldırmada silindi. Bilgisayarda önceden kurulu bir CodePartner yoktu; kullanıcının kurulumuna dokunulmadı.

Test sürücüsü hakkında not: İlk kurulu exe çalıştırmasında kendi yazdığım denetim betiği `DisplayVersion`'ı yanlış sorguladı (`reg query /f CodePartner /d` yalnızca "CodePartner" içeren değerleri döndürür). Bu ürün hatası değil; doğru sorguyla tekrarlandı ve PASS (yukarıdaki "Temiz kurulum" satırı).

## 6. Değişen dosyalar

| Dosya | Değişiklik |
|---|---|
| `package.json`, `package-lock.json` | 0.3.0 → 0.4.0 |
| `tests/live/orchestrator.live.test.ts` | S10 başarısız olduğunda orchestration hata metni ayrıntıya yazılıyor (yalnızca teşhis; PASS koşulu aynı) |
| `tests/live/last-orchestrator.json` | Bu aşamanın tam gerçek çalıştırması |
| `README.md`, `docs/DEVELOPMENT_ROADMAP.md` | 0.4.0 durumu |
| `CODEPARTNER_PHASE_10_5_1_REPORT.md` | Bu rapor |

## 7. "Bitti" ölçütleri

| Ölçüt | Durum |
|---|---|
| Kimlik bilgisi denetimi net, anahtar yazılmadan | Tamam (§1) |
| OpenRouter ve Gemma gerçek testleri yapıldı ya da gerekçesiyle işaretlendi | Tamam: R5 FAIL (hesap politikası), S10 FAIL (kararsız), R4/S7 NOT TESTED (§3) |
| Tüm regresyon testleri geçiyor | Tamam: typecheck, 357/357, E2E 40/40 |
| Yeni kurulum dosyası; temiz kurulum, yükseltme ve kurulu exe E2E | Tamam: 0.4.0; PASS, 9/9, 40/40 |

## 8. Açık konular ve öneriler (bu aşamada düzeltilmedi; yeni geliştirme yasaktı)

1. **R5: Yönlendirici, hesabın engellediği OpenRouter modellerini seçebiliyor.** Öneri: 404 "guardrail restrictions and data policy" yanıtını tanıyıp o modeli oturum boyunca kullanılamaz saymak ve sabitleme yoksa kurallı yedeğe geçmek. İsteğe bağlı olarak `:free` modelleri, kullanıcının eğitim verisi izni bilinmediği sürece düşük öncelikli tutmak. Ardından R5 yeniden çalıştırılmalı.
2. **S10 kararsızlığı:** Hangi zaman aşımının tetiklendiği belirlenmeli. Plan aşaması hata metnine zaman aşımının kaynağı eklenmeli (bağlantı mı, model bilgisi mi).
3. **Kod imzası ve otomatik güncelleme yok:** Dağıtım öncesi sertifika ve güncelleme kanalı gerekli.
4. Ortamdaki `OPENROUTER_API_KEY=<anahtar>` yer tutucusu kalıcı olarak kullanıcı ortamında duruyor. Test çalıştırıcısı bunu tanıyıp yok sayıyor, ama karışıklığı önlemek için kullanıcı silebilir. Bu aşamada dokunulmadı.
