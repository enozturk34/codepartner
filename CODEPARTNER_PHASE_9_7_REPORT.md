# CodePartner — Aşama 9.7 Raporu: Üretim Sertleştirmesi ve Gerçek Sağlayıcı Doğrulaması

Tarih: 2026-11-15 · Dal: `main` · Sürüm: 0.2.0

İşaretler: **PASS** (doğrulandı) · **FAIL** (başarısız) · **NOT TESTED** (gerekli erişim/veri yok) · **BLOCKED** (kural/uygunluk gereği bilinçli olarak çalıştırılmadı).
Sahte (mock) doğrulamalar gerçek sağlayıcı testlerinden ayrı tablolarda gösterilmiştir.

## Commit'ler
| Commit | Kapsam |
|---|---|
| `631d66f` | 9.7a — Claude Agent MCP izin köprüsü, denetim günlükleri (migration 9), abonelik/API ayrımı, proje ayarlarından anahtar sızdırma açığının kapatılması |
| `9c0ae3f` | 9.7b — Gerçek sağlayıcı test düzeneği (bütçeli), önbellek eşiği (minCacheTokens) düzeltmesi |
| (bu commit) | 9.7c — 0.2.0 installer, kurulum/yükseltme/kaldırma testi, dokümanlar ve bu rapor |

## Depo olayı (bildirim)
Çalışma sırasında `.git/refs/heads/main` dosyası tamamen sıfır baytla dolmuş halde bulundu (dosya sistemi düzeyinde bozulma; büyük olasılıkla ani kapanma/çökme). Git nesneleri sağlamdı (`git fsck` yalnızca bu ref'i bildirdi). Bozuk dosya yedeklendi ve dal, reflog'daki son commit'e (`631d66f`) geri bağlandı; veri kaybı yok, `git fsck` temiz. Aynı anda klasörde iki canlı test dosyası (`cache.live.test.ts`, `anthropic.live.test.ts`) bulundu; içerikleri incelendi, tasarımla uyumlu ve doğru oldukları için olduğu gibi kullanıldı.

## 1. Claude Code Permission Bridge
Mimari: **Claude Agent → CodePartner MCP Tool Bridge → Permission Engine → Tool Execution Engine**

| Madde | Sonuç | Kanıt |
|---|---|---|
| Yerleşik araçlar (Read/Edit/Write/Bash…) kapalı, yalnızca köprü araçları | PASS (mock CLI) | `--tools ""`, `--allowedTools mcp__codepartner__*`, `--permission-mode dontAsk` (resmi CLI/permissions dokümanı) |
| Dosya okuma/yazma/düzenleme/silme/taşıma, terminal, Git → köprü → izin motoru | PASS (mock CLI, gerçek MCP istemcisiyle) | `tests/claude-agent.test.ts` |
| Ask modu: yazma ve komut CodePartner arayüzünde onay ister; onay/ret uygulanır | PASS (mock CLI) | onayla dosya oluşur, retle oluşmaz ve Claude reddi araç sonucu olarak alır |
| Auto modu: proje içi yazma onaysız; güvenli listede olmayan komut onay ister | PASS (mock CLI) | |
| Role kapalı araç (ör. araştırma ajanında silme) listelenmez, çağrılırsa reddedilir | PASS (mock CLI) | |
| Değişiklik günlüğü: Agent ID, Session ID, yol, önceki hash, yeni hash, zaman, işlem | PASS (mock + E2E) | migration 9; ajan detayında "Değişiklik günlüğü" |
| Komut günlüğü: komut, çalışma dizini, çıkış kodu, sonuç | PASS (mock + E2E) | `command_log` |
| Köprü güvenliği: belirteçsiz/yanlış belirteç 401, tarayıcı Origin 403, yalnızca 127.0.0.1 | PASS | |
| Proje `.claude/settings.json` `env` bloğu ile API anahtarının başka sunucuya yönlendirilmesi | PASS (açık kapatıldı) | `--setting-sources user`, `--settings '{"disableAllHooks":true}'`, `--strict-mcp-config` |
| Gerçek Claude Code ile köprü | **PASS (gerçek, abonelik modu)** | Gerçek CLI 2.1.291 görevi yalnızca köprü araçlarıyla yaptı (`read_file`, `create_file`); köprü dışı çağrı 0, yerleşik araç bildirimi 0 (aşağıda §6) |

**Claude Agent'ın CodePartner kontrolünden kaçabileceği yerler (kalan riskler):**
- Kullanıcının kendi `~/.claude/settings.json` dosyasındaki `env` bloğu ve kurumsal (managed) politikalar uygulanır — kullanıcının/kurumun kendi yapılandırmasıdır, CodePartner değiştirmez.
- Abonelik modunda `--bare` kullanılmaz (bare OAuth girişini okumaz); kullanıcı düzeyindeki skill/plugin/CLAUDE.md yüklenebilir. Araçlar yine yalnızca köprüden geçer; plugin'lerin MCP sunucuları `--strict-mcp-config` ile yüklenmez.
- CLI init olayında yerleşik bir araç bildirilirse veya köprü dışı bir `tool_use` görülürse ajan olayına uyarı yazılır (kanıt toplamak için); gerçek CLI görevinde (abonelik modu, `--bare` olmadan, kullanıcı yapılandırması yüklüyken) bu uyarılardan hiçbiri oluşmadı.
- Önceki sürümde (9.2) Claude'un Edit/Write araçları izin motorunu, değişiklik günlüğünü ve dosya kilitlerini atlıyordu — 9.7a ile giderildi.

## 2. Claude Code Authentication
İncelenen resmi belgeler: code.claude.com/docs/en/legal-and-compliance, /headless, /cli-reference, /permissions, /mcp, /agent-sdk/cost-tracking.

Özet: OAuth (abonelik) Claude Code ve Anthropic uygulamaları içindir; üçüncü taraf geliştiriciler claude.ai girişini sunamaz, kimlik bilgilerini/oturum token'larını toplayamaz/saklayamaz, abonelik kullanımına aracılık edemez. Son kullanıcının değiştirilmemiş Claude Code ikili dosyasına kendi aboneliğiyle Anthropic'in akışıyla giriş yapması engellenmez. Claude Code'u ürün içinde çalıştırmak Ticari Koşulların kabulünü ve ikili dosyanın değiştirilmemesini, yerleşik kimlik doğrulama yöntemlerinin kaldırılmamasını gerektirir.

| Madde | Sonuç |
|---|---|
| Abonelik ve API anahtarı ayrı seçenekler | PASS |
| OAuth token okunmaz/dışa aktarılmaz/veritabanına kopyalanmaz (kaynak taraması, auth status'tan yalnızca genel alanlar, alt sürece OAuth değişkeni aktarılmaz) | PASS |
| Değiştirilmemiş resmi ikili dosya: Authenticode imzası (gerçek CLI) | PASS — `Valid`, `CN="Anthropic, PBC"` |
| Uygunluk kontrolü (imza + kullanıcının resmi girişi + Ticari Koşullar ve bireysel kullanım beyanı) | **PASS (gerçek)** — giriş yokken ve giriş yöntemi `claude.ai` değilken BLOCKED; kullanıcı girişi ve iki beyanla 5/5 |
| Abonelik modu bu makinede | **PASS (gerçek)** — kullanıcı `claude auth login` ile kendi Max aboneliğine resmi akışla giriş yaptı ve iki beyanı (`CP_ATTEST_OWN`, `CP_ATTEST_COMMERCIAL`) verdi; uygunluk geçmeden etkinleşmediği E2E'de ve aşağıdaki BLOCKED çalıştırmalarda doğrulandı |
| Dağıtım için ticari koşul uygunluğu | **BLOCKED / kullanıcı kararı** — CodePartner'ı dağıtan tarafın Anthropic Ticari Koşullarını kabul edip etmediğini yazılım doğrulayamaz; beyan olmadan abonelik kapalı kalır |

Not: API anahtarı modunda `--bare` (resmi, belgelenmiş bayrak) kullanılır; bu, ikili dosyayı değiştirmez ve abonelik yöntemi üründen kaldırılmamıştır (ayrı seçenek olarak mevcuttur). Bu yorum dağıtım öncesi Anthropic ile teyit edilmelidir.

## 3. OpenRouter gerçek API testi
Düzenek: `npm run test:real -- openrouter --model <düşük maliyetli model> --max-usd 0.02` (anahtar: `OPENROUTER_API_KEY` ortam değişkeni). Kapsam: gerçek HTTP, gerçek streaming, tool calling, input/output token, gerçek maliyet (`usage.cost`), sağlayıcı metadatası (`/generation`), hata durumları (geçersiz model, geçersiz anahtar), kullanım kaydı, anahtarın loglara/sonuç dosyasına yazılmaması. Her istekten önce en kötü durum maliyeti bütçeyle denetlenir.

Kullanıcı tarafından 2026-11-15 17:01'de ve metadata düzeltmesinden sonra 17:09'da `meta-llama/llama-3.1-8b-instruct` ile çalıştırıldı (bütçe $0.02, her çalıştırmada harcanan **$0.000015**). Tablo 17:09 çalıştırmasıdır; metadata dışındaki tüm sonuçlar iki çalıştırmada aynıdır.

| Madde | Sonuç | Kanıt (gerçek yanıt) |
|---|---|---|
| Gerçek HTTP (/models kataloğu ve fiyat) | **PASS (gerçek)** | 467 model; giriş $0.02/M, çıkış $0.04/M |
| Gerçek streaming | **PASS (gerçek)** | 15 metin parçası |
| Input/output token | **PASS (gerçek)** | giriş 31, çıkış 29, toplam 60 |
| Gerçek maliyet (`usage.cost`) | **PASS (gerçek)** | $0.00000178, generation id döndü |
| Kullanım kaydı (CodePartner UsageEngine) | **PASS (gerçek)** | kaynak provider/provider, fiyat anlık görüntüsü kaydedildi |
| Tool calling | **PASS (gerçek)** | `get_weather({"city":"İstanbul"})` |
| Hata durumları ve anahtarın sızmaması | **PASS (gerçek)** | geçersiz model → HTTP 400 "not a valid model ID"; geçersiz anahtar → HTTP 401 "User not found"; mesajlarda anahtar yok |
| Sağlayıcı metadatası (`/generation`) | **PASS (gerçek)** | sağlayıcı DeepInfra, model meta-llama/llama-3.1-8b-instruct, native token 31/29, total_cost $0.00000178 (stream yanıtındaki maliyetle aynı); kayıt 5. denemede (≈15 sn sonra) hazırdı |

17:01 çalıştırmasında metadata **FAIL** idi: `/generation` kaydı yanıttan birkaç saniye sonra oluşuyor, bekleme döngüsü vitest'in 5 sn varsayılan süre sınırını aştı ve sonuç rapora yazılmadı. Düzeltme: 8 deneme, artan bekleme, 120 sn test süresi; alınamazsa son HTTP durumu ve gövdenin başı kaydedilir.

İlk denemede (16:58) penceredeki ortam değişkeni anahtar biçiminde olmadığı için istekler 401 ile reddedildi (ücret yok). Çalıştırıcı artık bozuk biçimli değeri, gösterilmeden tanılıyor; temizlenebiliyorsa temizliyor, değilse anahtarı gizli olarak yeniden soruyor. O denemede "geçersiz model" testi de kimlik hatası (401) yüzünden yanlışlıkla PASS sayılmıştı; artık 400/404 bekleniyor.

Not: 17:01/17:03 çalıştırmalarının sonuç dosyaları, anahtarsız bir kuru çalıştırmayla yanlışlıkla üzerine yazılmış ve ekran çıktısından yeniden kurulmuştu. 17:09/17:10 çalıştırmaları dosyaları doğrudan, gerçek yanıtlarla yeniden yazdı; bu rapordaki tablolar bu dosyalardandır. Anahtarsız çalıştırmalar artık gerçek sonuçların üzerine yazmıyor.

## 4. Prompt caching gerçek testi
Düzenek: `npm run test:real -- cache --model <model> --max-usd 0.03`. Aynı model/sağlayıcı, sabit önek, aynı `session_id` ile iki ardışık istek; 1. istekte cache write, 2. istekte cache read sağlayıcı yanıtından okunur (cached tokens, cache write tokens, normal input, output, maliyetler, `cache_discount`). Cache hit yoksa neden belirlenir (minimum token, TTL, değişen önek, sağlayıcı değişimi, model desteği, eksik yanıt alanı). Gerçek isabet kanıtlanmadan tasarruf hesaplanmaz.

Kullanıcı tarafından 2026-11-15 17:03'te ve metadata düzeltmesinden sonra 17:10'da `anthropic/claude-haiku-5.5` ile çalıştırıldı (CodePartner planı: Anthropic otomatik önbellek, TTL 5 dk, sabit `session_id`; bütçe $0.03, harcanan **$0.000439** / **$0.000438**). Tablo 17:10 çalıştırmasıdır; önbellek sonuçları iki çalıştırmada aynıdır (yazma 3028 → okuma 3028).

| Madde | Sonuç | Kanıt (sağlayıcı yanıtı) |
|---|---|---|
| 1. istekte cache write | **PASS (gerçek)** | giriş 3032, `cache_write_tokens` 3028, okuma 0, çıkış 30, maliyet $0.0003939 |
| 2. istekte gerçek cache read (cache hit) | **PASS (gerçek)** | giriş 3032, `cached_tokens` 3028, yazma 0, çıkış 27, maliyet $0.00004418 |
| Normal / okuma / yazma maliyeti | **PASS (gerçek)** | okuma $0.000030 (3028 × $0.01/M), yazma $0.000378 (3028 × $0.125/M) |
| Sağlayıcı metadatası (`/generation`: sağlayıcı adı, `cache_discount`) | **PASS (gerçek)** | iki istekte de sağlayıcı "Claude Platform on AWS" (sağlayıcı değişimi yok); `cache_discount` 1. istek −$0.0000757 (yazma primi), 2. istek +$0.00027252 |
| Gerçek tasarruf | **PASS (gerçek, sağlayıcının bildirdiği)** | 2. istekte okuma indirimi $0.00027252 (katalog fiyatıyla hesaplanan $0.000273 ile örtüşüyor); 1. istekteki yazma primi $0.0000757 düşülünce iki istekte net **$0.00019682**. 2. isteğin maliyeti 1. isteğe göre ≈9 kat düşük |

17:03 çalıştırmasında metadata **FAIL** idi (alınamadı; o sürüm HTTP durumunu kaydetmiyordu). Aynı `fetchGeneration` düzeltmesiyle 17:10'da alındı.

Gözlem: CodePartner'ın önek tahmini (karakter/4 ≈ 1503 token) Türkçe metinde gerçek tokenlaşmanın (≈3032) yarısı çıktı. Eşik kararında tahmin düşük kaldığı için risk yalnızca önbellek parametresinin gereksiz yere gönderilmemesi yönünde; ileride tokenizer tabanlı sayım düşünülebilir.

Mock doğrulamaları:

| Madde | Sonuç |
|---|---|
| İstek gövdesinde yalnızca belgelenmiş alanlar, desteksiz modelde `cache_control` yok, sabit `session_id` | PASS (mock, gerçek HTTP gövdesi; E2E'de sahte OpenRouter'a giden gerçek istek) |
| Önbellek eşiği (minCacheTokens) doküman değerleriyle | PASS (düzeltildi: Haiku 5.5/Opus 5.5/Sonnet 5.5 → 512; önceki kod Haiku için 4096 kullanıyordu) |

## 5. Gerçek Anthropic API testi (abonelikten ayrı)
Düzenek: `npm run test:real -- anthropic --model claude-haiku-5-5 --max-usd 0.05` (resmi `@anthropic-ai/sdk`, `ANTHROPIC_API_KEY`). System bloğunda `cache_control`; `cache_creation_input_tokens` / `cache_read_input_tokens` / `input_tokens` / `output_tokens` API yanıtından.

Kullanıcı tarafından 2026-11-15 18:41'de kendi Console API anahtarıyla çalıştırıldı (anahtar gizli soruldu, kaydedilmedi; sonuç dosyasında anahtar yok). Bütçe $0.05, harcanan **$0.000587**.

| Madde | Sonuç | Kanıt (API yanıtı) |
|---|---|---|
| Gerçek bağlantı | **PASS (gerçek)** | `msg_011Ch4y5…`, model `claude-haiku-5-5`, `stop_reason=end_turn` |
| Kullanım metrikleri | **PASS (gerçek)** | 1. istek: giriş 34, önbellek yazma 4005 (`ephemeral_5m`), okuma 0, çıkış 43 (düşünme 40). 2. istek: giriş 34, yazma 0, okuma 4005, çıkış 36 (düşünme 33). `service_tier=standard` |
| 1. istekte önbellek yazma | **PASS (gerçek)** | 4005 token |
| 2. istekte önbellek okuma | **PASS (gerçek)** | 4005 token |
| Önbellek tasarrufu | **PASS (gerçek, doküman fiyatlarıyla hesaplandı)** | 2. istekte ≈$0.000360; 1. istekteki yazma primi ≈$0.000100 |

## 6. Gerçek Claude Code testi
Düzenek: `npm run test:real -- claude --auth subscription --max-usd 0.10` (abonelik) veya `--auth` olmadan (API anahtarı). Görev resmi CLI + MCP köprüsü + gerçek AgentRuntime ile; geçici demo projede.

Kullanıcı tarafından 2026-11-15 17:36'da **abonelik modu** ile çalıştırıldı (CLI'ın seçtiği model `claude-opus-5-5`; ücret yerine abonelik kotası). Görev: "README.md dosyasını oku ve NOTES.md adlı yeni bir dosyaya projeyi anlatan tek bir cümle yaz."

| Madde | Sonuç | Kanıt |
|---|---|---|
| Resmi CLI kurulumu ve sürümü | **PASS (gerçek)** | 2.1.291, `%USERPROFILE%\.local\bin\claude.exe` |
| Değiştirilmemiş ikili dosya imzası | **PASS (gerçek)** | Authenticode `Valid`, Anthropic, PBC |
| Giriş durumu okunması (token okunmadan) | **PASS (gerçek)** | `loggedIn=true`, `authMethod=claude.ai` |
| Abonelik uygunluğu | **PASS (gerçek)** | 5/5 (imza, resmi giriş, iki beyan, token okunmaması) |
| Görev başlatma ve tamamlanma | **PASS (gerçek)** | durum `completed` |
| Streaming/yapılandırılmış olaylar | **PASS (gerçek)** | AgentCreated, TaskAssigned, AgentStarted, PlanningStarted, ToolCallStarted, FileRead, ToolCallCompleted, FileChanged, UsageRecorded, AgentCompleted |
| Araç çağrıları köprüden (izin motoru yolu) | **PASS (gerçek)** | `read_file`, `create_file` |
| İzin denetimi: yerleşik araç yok, köprü dışı çağrı yok | **PASS (gerçek)** | köprü dışı 0, yerleşik araç uyarısı 0 |
| Dosya değişikliği ve değişiklik günlüğü (ajan, SHA-256) | **PASS (gerçek)** | NOTES.md oluştu (tek Türkçe cümle); günlük: `create NOTES.md 6447673b…` |
| İşlem kaydı (tool_calls + agent_events) | **PASS (gerçek)** | 2 araç kaydı, 12 olay |
| Kullanım metrikleri (CLI result mesajından) | **PASS (gerçek)** | giriş 21 519, çıkış 344, önbellek okuma 18 533, yazma 2 980; backend `claude-subscription`, maliyet 0 (`cost_source=subscription`, abonelik kotası) |
| Görev iptali (CLI süreç ağacı sonlandırılır) | **PASS (gerçek)** | iptal çağrısı kabul edildi, durum `cancelled` |
| API anahtarıyla görev | **PASS (gerçek)** | 2026-11-15 18:41, `--auth` olmadan (API anahtarı). Ayrıntılar aşağıdaki tabloda |

**API anahtarı yolu (2026-11-15 18:41, kullanıcının Console anahtarı, bütçe $0.10, harcanan $0.0312):**

| Madde | Sonuç | Kanıt |
|---|---|---|
| Görev başlatma ve tamamlanma | **PASS (gerçek)** | durum `completed`, model `claude-opus-5-5` |
| Olaylar, araçlar, izin denetimi | **PASS (gerçek)** | aynı 10 olay türü; `read_file`, `create_file` köprüden; köprü dışı 0, yerleşik araç uyarısı 0 |
| Dosya ve değişiklik günlüğü | **PASS (gerçek)** | NOTES.md (tek Türkçe cümle); günlük `create NOTES.md b19de965` |
| İşlem kaydı | **PASS (gerçek)** | 2 araç kaydı, 12 olay |
| Kullanım ve maliyet | **PASS (gerçek)** | giriş 12 612, çıkış 393, önbellek okuma 8 269, yazma 4 335; backend `claude-agent` (abonelik değil), maliyet $0.0312208, `cost_source=estimated` (CLI'ın bildirdiği tutar) |
| Görev iptali | **PASS (gerçek)** | durum `cancelled` |
| Aynı çalıştırmadaki abonelik yolu | BLOCKED (beklenen) | Bu çalıştırmada iki beyan (`CP_ATTEST_*`) verilmedi; uygunluk 3/5. Abonelik modu beyan olmadan kapalı kaldı, görev API anahtarıyla yapıldı |

Not: Kullanıcının Console hesabındaki $100 promosyon kredisi "API" ve "Agent SDK" için geçerli. Bu iki çalıştırmanın (≈$0.032) bu krediden düşüp düşmediği Console → Maliyet sayfasından teyit edilmeli; yazılım bunu göremez.

**Abonelik yolunun tekrarları (2026-11-15):** 18:43 BLOCKED (yeni terminalde beyan yoktu; uygunluk 3/5, görev başlatılmadı). 18:45 ve 18:47 **PASS**: uygunluk 5/5, tüm maddeler PASS, maliyet 0 (`claude-subscription`). 18:47'de kota gözlemi de PASS (§9).

Önceki çalıştırmalar: 17:04 BLOCKED (giriş yok, beyan yok). 17:31 BLOCKED: beyanlar verilmişti ama CLI o anda giriş yöntemini `api_key` bildirdi. Sonradan aynı durum yeniden üretilemedi; ortamda `ANTHROPIC_*` değişkeni yoktu ve sahte anahtarla da `claude.ai` bildirildi. Kesin neden bilinmiyor, büyük olasılıkla giriş akışı o anda tamamlanmamıştı. Önlem olarak giriş kontrolü artık abonelik göreviyle aynı temiz ortamda (`ANTHROPIC_*`/`CLAUDE_*` temizlenmiş) çalışıyor (`8bc0039`). Bu iki BLOCKED sonucu, uygunluk kontrolünün koşullar eksikken aboneliği gerçekten kapalı tuttuğunu da gösterir.

Not: Sonuç dosyasında "abonelik yolu" satırı, uygunluk geçtiği halde test kodundaki bir etiket hatası yüzünden `NOT TESTED` yazıldı; görev aynı çalıştırmada abonelikle tamamlandığı için burada PASS gösterildi ve etiket düzeltildi.

## 7. Paketlenmiş uygulama
`npm run dist` → `release/CodePartner-Setup-0.2.0.exe` (imzasız, ≈122 MB). Kurulum testi geliştirme ortamından ayrıdır: ayrı geçici kurulum klasörü ve ayrı kullanıcı verisi (`CODEPARTNER_USER_DATA`); gerçek `%APPDATA%\CodePartner` kullanılmadı. Görünmeyen masaüstünde çalıştırıldı.

`tests/e2e/upgrade.e2e.mts` (0.1.0 installer → 0.2.0 installer):

| Madde | Sonuç |
|---|---|
| Kurulum (sessiz, eski sürüm) ve ilk açılış | PASS |
| Eski sürümde gerçek veri (ayarlar, DPAPI şifreli anahtar, proje, oturum, sohbet, hafıza) | PASS |
| Yükseltme kurulumu (aynı klasör) | PASS |
| İlk açılış: sürüm 0.2.0, SQLite migration 5 → 9 | PASS |
| Eski ayarların ve verilerin korunması; yeni ayarların varsayılanlarla eklenmesi | PASS |
| Sağlayıcı bağlantıları (şifreli anahtar yükseltme sonrası çözülür, yerel sağlayıcı bağlanır) | PASS (sahte sağlayıcı) |
| Agent Control Center (yeni sohbet → ajan kaydı, kullanım, panel) | PASS |
| Model performans paneli, önbellek ayarları, Claude Code yapılandırması | PASS |
| Kapatma ve yeniden açma | PASS |
| Kaldırma (program dosyaları, kayıt defteri girdisi, masaüstü kısayolu; kullanıcı verisi korunur) | PASS |

Kurulu 0.2.0 exe üzerinde tam E2E (`CP_E2E_EXE`, 30 adım): **PASS — 30/30** (ayrı kurulum klasörü; ardından sessiz kaldırma: exe, kayıt defteri girdisi, masaüstü ve Başlat menüsü kısayolları temizlendi).

Not: Sessiz kurulum, kurulum boyunca kullanıcının masaüstüne ve Başlat menüsüne kısayol ekler; kaldırmada silinir (testle doğrulandı).

## 8. Test özeti (mock doğrulamaları)
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS — 21 dosya, 257/257 (önceki 227 + 30 yeni; 0.2.1 dahil) |
| E2E geliştirme yapısı (`tests/e2e/smoke.e2e.mts`) | PASS — 32/32 (önceki 29 + 9.7 güvenlik + hesap kullanımı + 0.2.1 dallandırma adımları) |
| Yükseltme/kurulum E2E | PASS — 9/9 |

## 9. Hesap kullanımı paneli (9.7 eki)
Ajan Yönetim Merkezi → Kullanım ve maliyet → "Hesap kullanımı".

| Madde | Sonuç |
|---|---|
| OpenRouter `GET /key`: bugün (UTC), bu hafta, bu ay, toplam, anahtar limiti/kalan, ücretsiz model sayacı; anahtar arayüzde/hata mesajında yok | PASS (mock HTTP, birim + E2E) |
| OpenRouter hesap bakiyesi | Gösterilmez: `/credits` yönetim anahtarı gerektiriyor (resmi doküman); bağlantı verilir |
| Claude kotası: CLI'ın `rate_limit_event` mesajı (durum, 5 saatlik ve haftalık oran, sıfırlanma) ayrıştırılır ve saklanır; süresi geçen pencere gösterilmez | PASS (birim; olay şeması kurulu CLI 2.1.291'in kendi şemasından alındı) |
| Gerçek CLI'ın bu olayı abonelik görevinde yaydığı | **PASS (gerçek)**, 2026-11-15 18:47: durum `allowed`, sınırlayan pencere `five_hour`; 5 saatlik %45 (sıfırlanma 2026-11-15 19:20), 7 günlük %34 (sıfırlanma 2026-11-21 04:00). `unifiedWindows` alanı geldi. Runtime değeri kaydetti; panelin okuduğu `lastClaudeRateLimit` aynı değeri döndürdü (`tests/live/phase97/claude-code.live.test.ts` → `quota`) |
| CodePartner'ın abonelikten payı (son 5 saat/7 gün/toplam; yalnızca `claude-subscription` kayıtları) | PASS (birim, sahte CLI ile entegrasyon) |
| Birleşik panodaki abonelik kutusu ayara göre | PASS (E2E: kapalıyken "Kapalı · API anahtarıyla") |
| Kota çubuklarının dolu hali (görsel) | NOT TESTED görsel olarak: gerçek veri artık var, ama panelin bu veriyle çizildiği ekranda doğrulanmadı. E2E'de kota gözlenmemiş hal doğrulandı |

Not: Claude kotası Claude'un tüm kullanımını kapsar (sohbet, Claude Code, diğer cihazlar) ve yalnızca CodePartner abonelikle görev çalıştırdığında güncellenir; panel son gözlem zamanını gösterir.

## 10. 0.2.1 ekleri ve installer
| Madde | Sonuç |
|---|---|
| Oturum dallandırma (tamamı / yanıttan; araç sonuçları, özet eşlemesi, kayıtlar kopyalanmaz, bypass devredilmez) | PASS (birim 9 test + E2E adımı) |
| Sabitleme ve arşiv | PASS (birim + E2E) |
| Dile duyarlı token tahmini: Türkçe önekte ≈2890 (gerçek ≈3000; eski karakter/4 ≈1503) | PASS (birim; ayar tek gerçek ölçüme dayanır, ±%20 sapma beklenir) |
| `release/CodePartner-Setup-0.2.1.exe` (imzasız, ≈122 MB) | Üretildi |
| Yükseltme 0.1.0 → 0.2.1 (migration 5 → 10) | PASS — 9/9 |
| Yükseltme 0.2.0 → 0.2.1 (migration 9 → 10), eski oturum dallandırılır/sabitlenir/arşivlenir | PASS — 9/9 |
| Kurulu 0.2.1 exe üzerinde tam E2E (`CP_E2E_EXE`; değişkenin geçtiği olmayan yolla ayrıca doğrulandı) | PASS — 32/32; ardından sessiz kaldırma: exe, kayıt girdisi, kısayollar temizlendi |

## Kullanıcıdan beklenenler
- **OpenRouter ve prompt önbelleği:** tamamlandı, tüm maddeler PASS (gerçek). Kullanıcıdan beklenen bir şey yok.
- **Gerçek Claude Code (abonelik):** tamamlandı, PASS (gerçek).
- **Anthropic API ve Claude Code'un API anahtarı yolu:** tamamlandı, PASS (gerçek), 2026-11-15 18:41. Toplam harcama ≈$0.032.
- **Claude kota olayı:** gerçek abonelik görevinde gözlendi, PASS (18:47).
- **Açık kalan:** Kota çubuklarının gerçek veriyle ekranda çizilmesi. Yalnızca görsel doğrulama; veri yolu PASS.
- **Ticari dağıtım:** CodePartner başkalarına dağıtılacaksa Anthropic Ticari Koşulları beyanı dağıtan tarafın kararıdır; yazılım bunu doğrulayamaz.

Sonuçlar `tests/live/phase97/results/*.json` dosyalarına yazılır (anahtar içermez).
