# CodePartner — Aşama 10.6 Raporu: Birleşik Çalışma Modları (Manual / Intelligent / Free)

Tarih: 2026-11-16 · Dal: `main` · Temel: `6306673` (0.4.0) · Sürüm numarası değişmedi (yeni kurulum dosyası bu aşamada üretilmedi).

İşaretler: **PASS (gerçek)** gerçek sağlayıcı/ortamla, **PASS (mock)** betiklenmiş model veya sahte sunucuyla, **NOT TESTED**, **FAIL**. Gerçek sağlayıcı sonuçları (§7.4) mock sonuçlarından (§7.1–7.3) ayrı tablodadır.

## 1. Özet

- Üst menüde **Manual / Intelligent / Free** mod seçici ve ayrıntı paneli. Mod **görev başında anlık görüntü** olarak alınır ve `run_modes` tablosuna yazılır; çalışan görev başka moda veya modele taşınmaz. Çalışan görev varken mod değiştirilirse kullanıcıya "görev mevcut modla sürsün" veya "durdur ve yeni modla yeniden başlat" sorulur.
- Mod kapsamı **oturum → proje → genel varsayılan**. Üçü de veritabanında saklanır ve yeniden açılışta korunur. Varsayılan **Manual**, yani önceki sürümlerin davranışı.
- **Free Mode güvenlik katmanı** (`src/main/modes/free-guard.ts`) main süreçte çalışır, arayüze bağlı değildir. Her LLM çağrısından (ilk deneme, yeniden deneme, yedek, bağlam sıkıştırma), Claude CLI başlatılmadan, her medya üretiminden ve MCP aracından önce devreye girer. Testlerde ücretli çağrıların sağlayıcıya **hiç gitmediği** doğrulandı (§7).
- Uygun ücretsiz model yoksa görev şu mesajla durur: "Bu görev için uygun ve doğrulanmış ücretsiz bir model bulunamadı. Yerel alternatifleri inceleyebilir veya görevi daha sonra tekrar deneyebilirsiniz." Ücretli bir modele geçilmez.
- Kullanım ve maliyet mod bazında ayrı tutulur. Maliyeti bilinmeyen çağrılar sıfır sayılmaz, ayrıca gösterilir. Engellenen çağrılar ve ihlaller sayılır.
- Yeni model indirilmedi. ComfyUI workflow'u değiştirilmedi.

## 2. Mimari: mevcut sistemlerin genişletilmesi

| Bileşen | Değişiklik |
|---|---|
| `src/shared/mode-types.ts` (yeni) | Mod tipleri, etiket ve açıklamalar, `FREE_NO_MODEL_MESSAGE`, katalog, rapor ve güvenlik olayı tipleri |
| `src/main/settings.ts` | `modes: { default, free: { allowCloud, cloudAck, allowMcp } }`. Varsayılan `manual`, bulut ve MCP kapalı |
| `src/main/persistence/migrations.ts` | **Migration 13**: `run_modes` (görev → mod), `cost_guard_events` (engellenen çağrı / ihlal), `sessions.operating_mode`, `projects.operating_mode` |
| `src/main/persistence/mode-repo.ts` (yeni) | Mod kayıtları, oturum ve proje tercihi, güvenlik olayları, mod bazında rapor (`usage_records` ile `run_modes`, `run_id` üzerinden birleştirilir; tek kaynak, çift sayım yok) |
| `src/main/modes/free-guard.ts` (yeni) | `FreeModeGuard`: `precheck`, `verify` (katalog ve tüm uç noktalar), `assertLlm`, `assertClaude`, `assertMedia`, `assertTool`, `postCall` (ihlal), `extraBody` (`provider.max_price = 0`) |
| `src/main/modes/free-select.ts` (yeni) | Free seçimi. Yönlendirici (10.5) analiz ve puanlamasını kullanır; aday kümesi güvenlik katmanıyla süzülür; önce yerel, sonra doğrulanmış $0 bulut |
| `src/main/modes/free-catalog.ts`, `manual.ts` (yeni) | Free kataloğu (dinamik), Manual modda yetenek eksikliği bilgilendirmesi |
| `src/main/providers/openrouter.ts` | `pricingAllZero` (tüm fiyat alanları tam 0, ada bakılmaz), `zeroPriceVerified`, `fetchOpenRouterEndpoints` (`GET /models/{id}/endpoints`) |
| `src/main/agent/runtime.ts` | Görev modu (`Run.mode`), **tek LLM geçiş noktası `modelStream`** (3 akış çağrısı bunu kullanır), `applyMode`, mod bazlı merkezi model, mod bazlı arka uç (`backendFor`), medya sarmalayıcıları, MCP süzgeci, Free'de engellenen çağrı için kullanım kaydı yazılmaz |
| `src/main/agent/routing/orchestrator-hooks.ts`, `service.ts` | Manual: görev başına yönlendirme kapalı. Free: `decide` = Free seçimi, yedek için `fallbackAllowed`. `pinFilter`: Free'de ücretli sabit model gerekçeyle yok sayılır |
| `src/main/agent/tracker.ts`, `shared/agent-types.ts` | Ajan görünümüne `operatingMode` ve `usedModels` (kullanım kayıtlarına göre gerçekten çağrılan modeller) eklendi |
| IPC (`ipc.ts`, `schemas.ts`, `register.ts`) | `modes:get`, `modes:set`, `modes:setFree` (bulut izni `cloudAck` olmadan reddedilir), `modes:freeCatalog`, `modes:usage`, `modes:guardEvents`. Sohbet akışına `mode` olayı eklendi |
| Arayüz | `components/modes/ModeSwitcher.tsx` (üst menü), `ModePanel.tsx` (kapsam, Manual, Intelligent, Free paneli), `ModeUsage.tsx` (Ajan Merkezi), `stores/modes.ts` |

Permission Engine değişmedi ve Free Mode'dan bağımsız çalışmaya devam ediyor. MCP araçları Free Mode'da önce maliyet süzgecinden, ardından izin motorundan geçer.

## 3. Modların davranışı

### Manual
- Merkezi analiz, planlama, alt ajanlar, sentez ve bağlam sıkıştırma: hepsi **oturumda seçili tek modelle** çalışır.
- Şunlar kullanılmaz: `orchestrator.centralModel`, planlayıcının önerdiği model, görev başına yönlendirme, otomatik yönlendirme (`autoRoute`), sağlayıcı yedeği, Claude Agent arka ucu.
- Talep modelin desteklemediği bir yetenek gerektiriyorsa (görsel girdi, kapalı veya kurulu olmayan medya motoru, tool calling olmayan modelde medya aracı) görev başında bildirim gösterilir (`mode` olayı ve toast). Görev başka modele devredilmez.
- Dosya, terminal, Git ve bilgisayar kontrolü araçları aynen çalışır.

### Intelligent
- 10.4 Orchestrator ve 10.5 yönlendirici birlikte çalışır. Bu moda geçildiğinde Merkezi Orchestrator, uzman model seçimi ve otomatik yönlendirme açılır; ayrıntılar panelden ve Ayarlar'dan değiştirilebilir.
- Merkezi model, rol sabitleme, gerekçe, alternatifler ve tahmini/gerçek maliyet 10.5'teki gibi çalışır. Buluta onaysız geçilmez.

### Free
- Model sırası:
  1. Kullanıcının açık seçimi doğrulanırsa o kullanılır (önce merkezi model ayarı, sonra oturum modeli).
  2. Değilse önce **yerel** modeller değerlendirilir.
  3. Yerel uygun model yoksa, kullanıcı izin ve onay verdiyse, **fiyatı tüm alanlarda $0 doğrulanmış** OpenRouter modelleri değerlendirilir.
- Görev türü analizi 10.5 yönlendiricisinden gelir (kodlama, araştırma vb.). Görsel, ses ve video yerel motorlarla üretilir. Animasyon için yerel bir motor yok; bu durum katalogda açıkça "yok" olarak gösterilir.
- Görev başlatılırken oturum modelinin sağlayıcı/anahtar ön denetimi Free'de atlanır (ör. anahtarsız bulut oturum modeli varken yerel model kullanılabilir); modeli Free seçimi ve güvenlik katmanı belirler.
- Oturumun kendi modeli sessizce değiştirilmez. Görev için seçilen model ve gerekçesi kullanıcıya bildirilir.
- Orchestrator açıksa plan görevleri de yalnızca doğrulanmış $0 adaylardan seçilir. Bu durumda `routing.enabled` kapalı olsa bile seçim yapılır; planlayıcının önerdiği model doğrulanmadan kullanılmaz. Uygun aday yoksa görev "desteklenmiyor" olarak işaretlenir ve şartnamedeki mesaj görev hatası olarak yazılır.

## 4. Free Mode güvenlik katmanı (backend)

Her çağrıdan önce denetlenenler:

| Denetim | Kural |
|---|---|
| Sağlayıcı | Claude (API anahtarı **veya abonelik**) her zaman reddedilir; abonelik ücretsiz sayılmaz. Bulut özel sağlayıcı: fiyat doğrulanamaz, reddedilir |
| Yerel adres | Ollama, LM Studio ve yerel özel sağlayıcı yalnızca loopback veya RFC 1918 adreste kabul edilir. Uzak bir "yerel" sağlayıcı reddedilir |
| Ollama bulut modelleri | `-cloud` / `:cloud` etiketli modeller (ollama.com hesabı veya kotası kullanır) reddedilir |
| Model kimliği | `openrouter/*` yönlendiricileri (`openrouter/auto`, `openrouter/free` …) reddedilir; gerçek model ve fiyat istekten önce bilinemez |
| Güncel fiyat | OpenRouter kataloğundaki **tüm** fiyat alanları (prompt, completion, request, image, web_search, internal_reasoning, önbellek, ses …) sayısal olarak tam 0 olmalı. `:free` adına güvenilmez. `-1`, eksik alan veya sayı olmayan değer = uygun değil |
| Uç nokta | `GET /models/{id}/endpoints`: isteğin yönlendirilebileceği **her** uç noktanın tüm fiyat alanları 0 olmalı. Liste alınamazsa model uygun değildir. OpenRouter taban adresi yalnızca `https://openrouter.ai` olabilir (testlerde loopback sahte sunucu) |
| Kullanıcı izni | Bulut için `modes.free.allowCloud` ve `cloudAck` gerekir. "Yalnızca yerel" gizlilik tercihi açıksa bulut kullanılmaz |
| Sunucu tarafı ikinci kilit | OpenRouter isteğine `provider.max_price = {prompt:0, completion:0, request:0, image:0}` eklenir |
| Çağrı sonrası | Sağlayıcı $0'dan farklı maliyet bildirirse **gizlenmez**: `violation` kaydı yazılır ve model bu çalışma oturumunda engellenir. Hesap veri politikası 404'ü (10.5.1 R5) gelirse model kullanılamaz sayılır |
| Medya | TTS, görsel ve video yalnızca bu bilgisayarda çalışan motorlarla. Yerel olmayan motor veya uç nokta engellenir |
| MCP | Maliyet doğrulanamadığı için Free Mode'da varsayılan kapalı. Model araç listesinde görmez; çağırırsa reddedilir ve kaydedilir |

Uygulandığı noktalar:
- `AgentRuntime.modelStream`: ajan döngüsü, merkezi plan ve sentez, bağlam sıkıştırma. Yeniden deneme ve yedek de aynı yoldan geçer; olay aşaması `call`, `retry` veya `fallback` olarak kaydedilir.
- `claudeLoop` ve `claudeComplete`: süreç başlatılmadan önce.
- ToolContext medya sarmalayıcıları ve `runTool` (MCP).

Doğrulama sonuçları 10 dk önbellekte tutulur, reddedilenler 1 dk. Engellenen çağrı `usage_records`'a yazılmaz çünkü sağlayıcıya istek gitmemiştir; `cost_guard_events`'e yazılır.

## 5. Arayüz

- **Üst menü:** Manual / Intelligent / Free segment kontrolü; her seçeneğin kısa açıklaması ipucunda. Ayrıntı düğmesi paneli açar.
- **Panel:**
  - Kapsam: genel, bu proje, bu oturum, "Devral".
  - Manual: seçili model ve kurallar.
  - Intelligent: Orchestrator durumu, merkezi model, uzman seçimi, otomatik yönlendirme, sabitlenen ajanlar, ilgili ayar ve gerekçe ekranlarına bağlantılar.
  - Free: güvence kutusu (Free API maliyeti, yerel çağrı sayısı, engellenen çağrı sayısı, ihlal), bulut izni (onay kutusu zorunlu), MCP izni, görev türüne göre ücretsiz seçenek, yerel modeller, doğrulanmış bulut modelleri, yerel medya, "ücretsiz görünen ama reddedilen" modeller (gerekçeleriyle).
- **Çalışan görev varken mod değişimi:** onay diyaloğu. Seçenekler: görev mevcut modla sürsün / durdur ve yeni modla yeniden başlat.
- **Ajan Yönetim Merkezi:**
  - Görev satırında mod rozeti.
  - Ayrıntıda "Çalışma modu" ve "Gerçekten çağrılan modeller". Bu liste `usage_records`'tan gelir; örnek model adı gösterilmez.
  - "Çalışma moduna göre kullanım ve maliyet" kartı: görev, çağrı, yerel çağrı, token, maliyet, "+N bilinmiyor". Model ve sağlayıcı bazında döküm ve güvenlik olayları da bu kartta.

## 6. Maliyet ve kullanım

- `modes:usage` raporu üç modu her zaman ayrı satırda verir. Ayrıca 10.6 öncesi kayıtlar için "mod yok" satırı vardır.
- Rapor alanları: görev sayısı, çağrı, yerel çağrı, giriş/çıkış token, bilinen maliyet toplamı, maliyeti bilinmeyen çağrı sayısı. Ayrıca model ve sağlayıcı bazında döküm, görev başına maliyet (son 50), engellenen çağrı ve ihlal sayısı.
- **Free API maliyeti** sağlayıcının bildirdiği değerdir. Beklenen değer $0'dır ama sabit $0 yazılmaz: bir ihlal olursa gerçek değer görünür.
- Yerel elektrik ve donanım gideri API maliyetine dahil edilmez; arayüzde bu ayrıca belirtilir.

## 7. Testler

### 7.1 Birim ve entegrasyon — yeni `tests/operating-modes.test.ts` (22 test, betiklenmiş model; ağ yok)

| # | Şartname senaryosu | Sonuç | Kanıt |
|---|---|---|---|
| 1 | Manual'da seçilen modelin korunması | **PASS (mock)** | Merkezi model ayarı ve planlayıcı önerisi başka model olsa da planlayıcı, alt ajan ve sentez isteklerinin hepsi oturum modeliyle; Claude arka ucu ayarlı roller yerleşik arka uçta; yönlendirme kaydı 0 |
| 2 | Manual'da otomatik geçişin engellenmesi | **PASS (mock)** | `router.mode=auto` iken `route` olayı yok; sağlayıcı hatasında (HTTP 503) yedeğe geçilmedi, görev başarısız |
| 3 | Intelligent'ta otomatik seçim | **PASS (mock)** | Görev başına karar `automatic` ve gerekçeli; karmaşık kod görevi en güçlü yerel modelde |
| 4 | Uzman ajan sabitleme | **PASS (mock)** | Intelligent: `pinned`, istekler sabit modelle. Free: ücretli sabit model "sabit modeli kullanılmadı: Free Mode…" gerekçesiyle yok sayıldı, ücretli modele istek yok |
| 5 | Free'de yerel model seçimi | **PASS (mock)** | Oturum modeli ücretli; tüm istekler yerel `gemma4:12b`; bildirim notu; oturum modeli değişmedi; kullanım yerel ve $0 |
| 6 | Free'de ücretsiz OpenRouter modeli | **PASS (mock)** | Yerel yokken `good/coder:free` seçildi (`trick/model:free` ve `openrouter/free` elendi); uç nokta denetimi yapıldı; istekte `max_price=0`; maliyet $0 |
| 7 | Ücretli model çağrısının engellenmesi | **PASS (mock)** | Sağlayıcıya **0 istek**; tam mesaj. Seçim kancası ücretli model döndürecek şekilde bozulduğunda bile çağrı noktası engelledi (`blocked`, aşama `call`), 0 istek |
| 8 | Ücretsiz model yokken kontrollü durma | **PASS (mock)** | Bulut izni yokken $0 bulut modeli de kullanılmadı; şartnamedeki mesaj birebir; ana ajan `failed`, 0 istek |
| 9 | Medya üretiminde ücretli API engeli | **PASS (mock)** | Yerel olmayan görsel motoru hiç çağrılmadı (0 çağrı, dosya yok, `media` olayı). Yerel motorla aynı görev çalıştı (1 çağrı, PNG yazıldı) |
| 10 | Retry sırasında ücretli fallback engeli | **PASS (mock)** | Yönlendirici hatası benzetimi: "$0 tahminli" ücretli aday yedeğe sızdı. Yedek seçildi ama çağrı noktasında engellendi (aşama `fallback`), 0 istek. Kullanıcının "yeniden dene"si de engellendi (aşama `retry`) |
| 11 | Mod değişikliğinin aktif görevi bozmaması | **PASS (mock)** | Görev sürerken genel mod Free yapıldı. Çalışan görev Manual ve ücretli modelle hatasız bitti (`run_modes=manual`); sonraki görev Free ve yerel modelle |
| 12 | Oturum ve proje tercihlerinin korunması | **PASS (mock)** | Öncelik oturum → proje → genel; ikinci oturum projeden devraldı; dosya veritabanı kapatılıp açılınca tercihler aynı; "Devral" (null) çalışıyor |
| 13 | Token ve maliyet kayıtlarının doğruluğu | **PASS (mock)** | Intelligent 1000/200 token, $0.0036. Manual: fiyatı bilinmeyen çağrı $0 sayılmadı, "1 bilinmiyor". Free: 1 yerel çağrı, $0. Engellenen 1; görev 4; Ajan Merkezi'nde gerçekten çağrılan model doğru |
| 14 | Free'nin backend güvenlik kontrolü | **PASS (mock)** | Arayüz olmadan doğrudan `send`: Claude merkezi model ve Claude arka uçları ayarlı olsa da yalnızca yerel model; MCP süzgeci. Birim testleri: fiyat kuralı, Claude, Ollama bulut, uzak adres, özel sağlayıcı, yönlendirici, -1, eksik/ek ücret alanı, ücretli uç nokta, izin/onay yok, `postCall` ihlali, `max_price`, medya |
| 15 | Yeniden başlatmada modun korunması | **PASS (mock)** | Aynı veritabanından yeni `SettingsService` ve `AgentRuntime`: genel mod ve tercihler korunuyor (12 ile aynı test). Arayüzde E2E ile de doğrulandı (§7.3) |
| – | Free kataloğu | **PASS (mock)** | Yerel, doğrulanmış bulut, reddedilenler (gerekçeli; ücretli model "ücretsiz görünen" listesine konmaz), görev önerisi, animasyon "yok" |
| – | Manual yetenek notları | **PASS (mock)** | Görsel motor kapalı, vision yok ve "devredilmez" notları üretiliyor |

**Gerçek HTTP ile sahte OpenRouter sunucusu** (`tests/mock-llm-server.mts`'e `/models/{id}/endpoints` eklendi):

| Test | Sonuç |
|---|---|
| 6) `:free` modelin uç noktası gerçek `fetch` ile doğrulanır; `/chat/completions` gövdesinde `provider.max_price` 0 | **PASS (mock)** |
| 7) Uç noktalarından biri ücretli olan `:free` model: `/chat/completions` isteği **0**. Ücretli oturum modelinde istekler yalnızca doğrulanmış `:free` modele gider | **PASS (mock)** |

### 7.2 Regresyon (mock)

| Test | Sonuç |
|---|---|
| `npm run typecheck` (node, web, e2e) | **PASS** |
| Birim/entegrasyon `npx vitest run` | **PASS: 379/379** (29 dosya). Önceki 357 testin tamamı ve 22 yeni test |

**Mevcut testlerde yapılan değişiklikler ve gerekçesi:**
- `claude-agent.test.ts`, `orchestrator.test.ts`, `model-router-runtime.test.ts`, `router.test.ts`: kurulumlarına `modes: { default: 'intelligent' }` eklendi. İlk çalıştırmada bu dosyalardan 19 test başarısız oldu, çünkü test ettikleri özellikler (Claude arka ucu, ayrı merkezi model, görev başına yönlendirme, otomatik geçiş) şartnameye göre artık yalnızca Intelligent modda çalışıyor ve yeni varsayılan Manual. **Beklentiler değiştirilmedi**; yalnızca mod yapılandırıldı. Manual'da bu özelliklerin kapalı olduğunu yeni testler (1, 2, 14) doğruluyor.
- `tests/mock-llm-server.mts`: `orEndpoints` ve `extraOrModels` seçenekleri eklendi. Varsayılan yanıtlar aynı.

### 7.3 E2E (gerçek Electron, görünmeyen masaüstü, sahte model sunucusu)

Komut: `npm run build`, ardından `npm run isolated -- npm run test:e2e` (`test:e2e` derleme yapmaz; ilk denemeler eski `out/` derlemesiyle koştuğu için 10.6 adımları kanal izni hatası verdi, derlemeden sonra tekrarlandı).

**Sonuç: PASS 42/42.** Önceki 40 adımın hepsi ve 2 yeni adım:

| Adım | Sonuç |
|---|---|
| Çalışma modları (10.6): üst menüde Manual/Intelligent/Free. Intelligent seçilince Orchestrator ve yönlendirici açılır, panel görünür. Free paneli: dinamik yerel katalog, görev türüne göre seçenek, medya. Bulut izni onaysız reddedilir (`CLOUD_ACK_REQUIRED`). Onayla doğrulanmış katalogda yalnızca `google/gemma-4-31b-it:free` var; `openrouter/free` "Yönlendirici" gerekçesiyle reddedildi. Oturum modeli ücretli OpenRouter modeliyken görev yalnızca yerel `gemma4:12b`'ye gitti, OpenRouter'a **0 istek**. Free API maliyeti $0. Ajan Merkezi satırında "Free" rozeti, ayrıntıda gerçekten çağrılan `ollama/gemma4:12b` | **PASS (mock)** |
| Çalışma modu yeniden başlatmada korunur: ikinci açılışta Free seçili, ardından Manual'e dönülür | **PASS (mock)** |
| İkinci açılışta gerçek Türkçe ses (10.1) | **PASS (gerçek TTS)** |
| İkinci açılışta gerçek ComfyUI/Z-Image görsel (10.2) ve video (10.3) | **NOT TESTED**: Unreal Editor ve Blender açıktı (GPU kullanımda). Kullanıcının GPU'su meşgul edilmesin diye `CP_E2E_COMFY_RUNTIME` boş bir yola verildi, adımlar "ortam yok — atlandı" olarak geçti. Bu aşamada ComfyUI koduna dokunulmadı |

**E2E'de yapılan test değişiklikleri:**
- 10.4 ve 10.5 adımlarının başına Intelligent mod seçimi eklendi. Bu adımların kendi ayar akışı korundu; gerekçe §7.2 ile aynı.
- 10.1 (ses atıfı "CC BY 4.0") ve 10.2 (görsel lisansı "Apache-2.0") kontrolleri, metin eşzamansız `voice:status` / `image:status` yanıtından geldiği halde bekleme yapmıyordu. Bu bir yarıştı: 0.4.0'ın eski derlemesiyle bu ortamda iki kez başarısız oldu. Kontroller aynı beklentiyle metnin yüklenmesini bekleyecek hale getirildi; durum 26–37 ms'de yükleniyor. Metin gelmezse adım yine başarısız olur.

### 7.4 Gerçek sağlayıcı testleri — `tests/live/free-mode.live.test.ts` (sonuç: `tests/live/last-free-mode.json`)

Komut: `npx vitest run -c vitest.live.config.mts tests/live/free-mode.live.test.ts`. 2026-11-16 02:44 (+03). Ortamdaki `OPENROUTER_API_KEY` yer tutucu (10.5.1 §1) olduğu için test bu değişken olmadan çalıştırıldı. **Sohbet isteği gönderilmedi; harcama $0.**

| # | Senaryo | Sonuç | Ayrıntı |
|---|---|---|---|
| F1 | Gerçek OpenRouter kataloğunda ön denetim (anahtarsız `GET /models`) | **PASS (gerçek)** | 467 model. Adı `:free` olan 14, tüm fiyat alanları $0 olan 17, değişken fiyatlı 8. 7 yönlendirici modelin (`openrouter/auto`, `/free`, `/fusion`, `/pareto-code` …) **hepsi reddedildi**. 25 ücretli örnekten geçen **0** |
| F2 | Gerçek uç nokta fiyatlarıyla doğrulama (`GET /models/{id}/endpoints`) | **PASS (gerçek)** | 6 adet $0 model: guard kararı uç nokta listesiyle tutarlı (hepsi doğrulandı, her biri 1 uç nokta, tümü $0). Ücretli `google/gemini-4-hydrogen` reddedildi |
| F3 | Gerçek katalogla Free seçimi (yerel yok, oturum modeli ücretli) | **PASS (gerçek)** | Ücretli oturum modeli yerine `liquid/lfm-3-1.7b:free` seçildi (uç noktası $0). Model akışı test içinde kesildi, OpenRouter'a sohbet isteği gitmedi |
| F4 | Gerçek Ollama (`gemma4:12b`) ile Free Mode görevi | **NOT TESTED** | GPU kullanır. Test sırasında Unreal Editor ve Blender açıktı (VRAM 4.1/12.3 GB); kullanıcı onayı olmadan GPU yükü başlatılmadı. Çalıştırmak için: `CP_LIVE_OLLAMA=1 npx vitest run -c vitest.live.config.mts tests/live/free-mode.live.test.ts` |
| F5 | Gerçek OpenRouter ücretsiz model sohbeti | **NOT TESTED** | Geçerli anahtar yok (ortamdaki değer yer tutucu). Ücretli istek başlatılmadı |

Gerçek ortamda doğrulanamayanlar: `provider.max_price` alanının gerçek OpenRouter tarafından kabul edildiği (yalnızca sahte sunucuda doğrulandı), gerçek ücretsiz modelde `usage.cost = 0` dönüşü, hesap veri politikası 404'ünün Free Mode'da işlenmesi. F3'te seçilen `liquid/lfm-3-1.7b:free`, 10.5.1 R5'te hesabın veri politikasınca engellenen modeldi; Free Mode bu 404'ü alınca modeli oturum boyunca kullanılamaz sayar, ancak **aynı görev içinde başka bir ücretsiz modele otomatik geçmez** (bkz. §8).

## 8. Bilinen sınırlamalar

1. **F4 ve F5 gerçek ortamda çalıştırılmadı** (GPU onayı, geçerli anahtar). `max_price` gövde alanının gerçek OpenRouter'daki davranışı doğrulanmadı. Alan reddedilirse ücretsiz model çağrıları başarısız olur; bu durumda sessizce ücretliye geçilmez, görev hata verir.
2. **Free'de veri politikası 404'ü:** model oturum boyunca engellenir, sonraki görev başka ücretsiz modeli seçer. Ancak doğrudan yürütmede aynı görev otomatik yeniden seçilmez; kullanıcı yeniden dener. Orchestrator görevlerinde kurallı yedek yalnızca doğrulanmış $0 adaylara geçer.
3. **Terminal komutları** (ör. `curl` ile ücretli bir API'ye istek) Free Mode tarafından denetlenmez; yalnızca izin motorundan geçer. MCP araçları Free'de varsayılan kapalı.
4. **Intelligent'a geçiş** Merkezi Orchestrator'ı, uzman seçimini ve otomatik yönlendirmeyi genel ayar olarak açar. Kapsam oturum veya proje olsa bile bu ayarlar geneldir. Manual'e dönmek Orchestrator'ı kapatmaz; Manual'de Orchestrator açıksa planlama ve alt ajanlar aynı tek modelle yapılır.
5. Görev başına maliyet satırları yalnızca 10.6 ve sonrası görevler içindir. Eski kayıtlar "mod yok" satırında görünür.
6. Animasyon için yerel motor yok (MG-Styles-15 entegre değil). Katalogda "yok" olarak gösterilir.
7. Mod başka bir pencereden veya doğrudan IPC ile değiştirilirse üst menüdeki seçici bunu bir sonraki oturum değişikliğine ya da görev başlangıcına kadar göstermeyebilir. Backend her zaman güncel tercihi kullanır.
8. Yeni kurulum dosyası üretilmedi. Migration 13 için yükseltme testi (`upgrade.e2e.mts`) bu aşamada çalıştırılmadı.

## 9. Değişen dosyalar

- Yeni: `src/shared/mode-types.ts`, `src/main/modes/{free-guard,free-select,free-catalog,manual}.ts`, `src/main/persistence/mode-repo.ts`, `src/renderer/src/components/modes/{ModeSwitcher,ModePanel,ModeUsage}.tsx`, `src/renderer/src/stores/modes.ts`, `tests/operating-modes.test.ts`, `tests/live/free-mode.live.test.ts`, `tests/live/last-free-mode.json`, bu rapor.
- Değişen: `runtime.ts`, `orchestrator-hooks.ts`, `routing/service.ts`, `tracker.ts`, `providers/openrouter.ts`, `settings.ts`, `migrations.ts`, `repositories.ts`, IPC (`shared/ipc.ts`, `ipc/schemas.ts`, `ipc/register.ts`), `shared/types.ts`, `shared/agent-types.ts`, `Header.tsx`, `AgentsView.tsx`, `stores/chat.ts`, testler (§7.2), `tests/e2e/smoke.e2e.mts`, `README.md`, `docs/DEVELOPMENT_ROADMAP.md`.

## 10. "Bitti" ölçütleri

| Ölçüt | Durum |
|---|---|
| Üç mod çalışıyor ve kalıcı | Tamam (§7.1: 1–3, 5–8, 11, 12, 15; §7.3) |
| Free guard backend'de her çağrı, retry ve fallback'te uygulanıyor; testle kanıtlandı | Tamam (§7.1: 7, 9, 10, 14; gerçek fiyat verisiyle F1–F3) |
| Typecheck, tüm birim testleri (357+), E2E (40+) | Tamam: typecheck PASS; birim 379/379 (357 korunarak +22); E2E 42/42 (40 korunarak +2) |
| Rapor ve commit'ler | Tamam |
