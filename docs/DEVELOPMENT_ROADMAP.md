# CodePartner — Geliştirme Yol Haritası

Durum etiketleri: ✅ tamamlandı (testleri çalıştırıldı) · 🟡 kısmen · ⬜ başlanmadı

| Aşama | Kapsam | Kabul testleri | Durum |
|-------|--------|----------------|-------|
| 0 | Mimari ve dokümantasyon | — | ✅ |
| 1 | Electron/React/TS altyapısı, güvenli IPC, SQLite, sidebar, sohbet, composer, model seçici, ayarlar, terminal paneli | 1, 14, (12 terminal düzeyinde) | ✅ (38 birim + 8 adımlı e2e) |
| 2 | Ollama + LM Studio: algılama, model listesi, streaming sohbet, model değiştirme, model indirme/silme | 2 | 🟡 algılama/liste/streaming/model değiştirme hazır (sahte sunucuyla test edildi); model indirme/silme ve gerçek Gemma 4 testi kaldı |
| 3 | Tool registry, dosya + terminal + Git araçları, Agent Runtime, Monaco + diff | 3, 4, 5, 6, 8, 9 | ✅ (sahte model sunucusuyla; 95 birim + 12 adımlı e2e) |
| 4 | Permission Engine (Ask/Auto/Bypass), yedek/işlem günlüğü, geri alma, Git checkpoint | 7, 15 | ✅ (122 birim + 17 adımlı e2e) |
| 5 | OpenRouter (katalog, fiyat, ücretsiz filtre, `openrouter/free`), özel sağlayıcı, safeStorage | 10, 11 | ✅ (sahte OpenRouter sunucusuyla e2e; katalog gerçek API'den de doğrulandı) |
| 6 | Playwright tarayıcı araçları, Windows UI Automation, ekran görüntüsü + vision | 13 | ✅ (gerçek Edge + gerçek WinForms test uygulaması; 152 birim + 20 adımlı e2e) |
| 7 | Multi-agent, proje hafızası, context compression, MCP | (U11) | ✅ (sahte model + gerçek stdio MCP sunucusu; 166 birim + 23 adımlı e2e) |
| 8 | Birim/entegrasyon/E2E testleri, NSIS installer, README | tümü | ✅ (166 birim + 23 adımlı e2e; e2e paketli ve kurulu exe'de de geçti; installer kur/kaldır doğrulandı; gerçek model için canlı test hazır, çalıştırılmadı) |

## Kabul testi eşlemesi
1. Uygulama açılır, proje klasörü seçilir → Aşama 1
2. Yerel Gemma modeli cevap verir → Aşama 2 (Ollama/LM Studio + Gemma 4 kurulu olmalı)
3. Proje dosyalarını okur → Aşama 3
4. Yeni dosya oluşturur → Aşama 3
5. Var olan dosyayı düzenler → Aşama 3
6. Diff gösterilir → Aşama 3
7. Auto/Bypass'ta gereksiz izin istemez → Aşama 4
8. Terminal çıktısı modele döner → Aşama 3
9. Hata analizi + yeniden deneme → Aşama 3
10. OpenRouter'a geçiş → Aşama 5
11. API anahtarı şifreli → Aşama 5 (safeStorage altyapısı Aşama 1'de)
12. Uzun terminal işlemi durdurulur → Aşama 1 (panel), Aşama 3 (ajan aracı)
13. Bilgisayar kontrolü test uygulamasında çalışır → Aşama 6
14. Yeniden başlatmada oturumlar korunur → Aşama 1
15. Bypass'ta bile korunan işlemler engellenir → Aşama 4

## Aşama 3'te yapılanlar
- `src/main/tools/`: 28 araç (13 dosya, 6 terminal, 8 Git, `update_plan`), Zod şemalarından JSON Schema.
- `src/main/agent/runtime.ts`: planla → araç çağır → doğrula → izin → onay → çalıştır → sonucu geri ver döngüsü; streaming, iptal, duraklat/sürdür, adım sınırı, araç zaman aşımı, görev sırasında araya girme, hata kurtarma.
- Native tool calling + doğrulanmış metin protokolü (`tool_call` bloğu); model native'i reddederse otomatik geçiş.
- Bağlam yönetimi: eski araç çıktılarını kısaltma, eski turları çıkarma (`agent/history.ts`).
- `PermissionEngine` (Aşama 3 politikası = "Onay iste"), komut risk sınıflandırıcı (korunan işlemler her zaman engelli).
- Değişiklik günlüğü (`file_changes`, önce/sonra içerik) ve denetim kaydı (`tool_calls`).
- Arayüz: araç kartları + satır içi onay, diff, sağ panel (plan / değişiklikler / araçlar), Monaco editör ve diff editörü, Agent ayarları.

## Aşama 4'te yapılanlar
- `PermissionEngine`: Onay iste / Otomatik / İzinleri atla modları; sıra: korunan işlem → yasaklı dizin/yol → kurallar (deny > ask > allow) → mod matrisi.
- Mod önceliği: oturum → proje → genel varsayılan; mod her araç çağrısında yeniden okunur (görev sırasında değiştirilebilir).
- Bypass için arka uçta açık onay zorunlu (`acknowledged`), arayüzde ne yetki verildiğini ve neyin engelli kaldığını gösteren diyalog.
- Kalıcı kurallar (`permission_rules`): genel/proje/oturum; komut öneki veya glob; onay kartında "bu oturumda / projede hep izin ver".
- İzinli dış dizinler (okuma otomatik, yazma onaylı) ve yasaklı dizinler/yollar.
- Geri alma: tek değişiklik veya oturumun tamamı; çakışma tespiti; ikili dosyalar silinmeden önce yedeklenir.
- Git checkpoint: görevdeki ilk değiştirici işlemden önce otomatik (`git stash create` + `refs/codepartner/*`), elle oluşturma, geri yükleme (öncesinde güvenlik checkpoint'i).
- Arayüz: üst çubukta mod seçici, Ayarlar → İzinler (kurallar, dizinler, işlem geçmişi, sıfırlama), Proje ayarları, sağ panelde geri alma ve checkpoint sekmesi.

## Aşama 5'te yapılanlar
- `ProviderRegistry`: yerel, OpenRouter ve özel OpenAI uyumlu sağlayıcıları tek arayüzde çözer; anahtarlar yalnızca istek başlığı hazırlanırken DPAPI'den çözülür.
- OpenRouter: dinamik katalog (`/models`, 6 saat önbellek + çevrimdışı yedek), anahtar doğrulama (`/key`), ücretsiz/araç/görsel filtreleri, fiyat ve bağlam bilgisi, `openrouter/free` yönlendiricisi, `usage.cost` ile gerçek maliyet (yoksa katalog fiyatından tahmin).
- Özel sağlayıcılar (`model_providers` tablosu): ad, base URL, şifreli anahtar, model ID'leri, bağlam, tool calling / görsel / streaming beyanı, yerel/bulut konumu; akışsız sağlayıcılar için tek parça yanıt desteği.
- Bulut geçiş onayı: yerel → bulut (veya başka bir buluta) geçiş arka uçta `cloudAck` olmadan reddedilir; arayüzde hangi verinin gideceğini anlatan diyalog ve üst çubukta "Bulut" göstergesi.
- Oturum sırasında model değişimi, son kullanılan modeller, mesaj ve oturum bazında maliyet gösterimi.

## Aşama 6'da yapılanlar
- **Masaüstü (UI Automation):** Kalıcı bir PowerShell host süreci, Windows'un yerel UIA COM API'sini (UIAutomationCore) C# interop ile kullanır (`src/main/computer/uia-native.cs`, `uia-host.ps1`). Betik dosya olarak çalıştırılmaz, scriptblock olarak yüklenir — çalıştırma ilkesi değiştirilmez. Yönetilen `System.Windows.Automation` istemcisi bu Windows sürümünde Win32/WinForms kontrollerini "Pane" olarak gördüğü için yerel COM tercih edildi.
- Araçlar: `desktop_list_windows`, `desktop_inspect` (erişilebilirlik ağacı, [eN] referansları), `desktop_find`, `desktop_focus_window`, `desktop_invoke` (Invoke/Toggle/Select/Expand), `desktop_set_value` (ValuePattern), `desktop_click` (son çare), `desktop_type`, `desktop_key`, `desktop_screenshot`.
- **Tarayıcı (Playwright):** `playwright-core` + sistemde kurulu Edge/Chrome (tarayıcı indirilmez), CodePartner'a ait ayrı profil, indirmeler kapalı. Araçlar: `open_url`, `browser_navigate`, `browser_read_page` ([bN] referansları + güvenilmeyen içerik uyarısı), `browser_click`, `browser_fill`, `browser_type`, `browser_select`, `browser_wait`, `browser_screenshot`, `browser_close`.
- **Güvenlik:** Hedef her eylemden önce sorgulanır (`riskAsync`); parola/OTP/kart alanları, güvenlik ve parola yöneticisi uygulamaları ve CodePartner'ın kendi penceresi korunan işlemdir. Yalnızca http/https adresleri. Ekran görüntüsü bulut modele gidecekse her modda onay (ayarla "her zaman izin ver" seçilebilir).
- **Vision:** Ekran görüntüleri ek olarak saklanır; model görsel destekliyorsa son 2 görüntü araç sonuçlarından sonra kullanıcı mesajı olarak iletilir.
- **Arayüz:** Ayarlar → Computer Use (açık onay diyaloğu), üst çubukta durum ve çalışırken yanıp sönen "Durdur" düğmesi, genel acil durdurma kısayolu **Ctrl+Alt+Q**, araç kartlarında hedef uygulama ve ekran görüntüsü önizlemesi.

## Aşama 7'de yapılanlar
- **Alt ajanlar:** Ana ajan `spawn_subagent` ile araştırma, kod, test ve inceleme alt ajanlarına görev verir. Her rolün kendi araç seti vardır (araştırma/inceleme salt okunur, test komut çalıştırır ama dosya yazmaz, kod ajanı dosya yazar). Alt ajan ayrı bir alt oturumda (`sessions.parent_id`, `agent_role`) çalışır ve ana ajana kısa bir rapor döner. Salt okunur roller paralel çalışabilir; kod ajanları sırayla çalışır.
- **Çakışma kontrolü:** `FileLockManager` yazma/silme araçlarından önce dosya kilidi alır; başka bir ajanın düzenlediği dosyaya yazma "Çakışma" hatasıyla reddedilir. Kilitler görev bitince bırakılır.
- **İzinler:** Alt ajanların her araç çağrısı ana ajanla aynı izin motorundan ve aynı onay akışından geçer; rolüne ait olmayan araç reddedilir.
- **Proje hafızası:** `project_memory` tablosu (bilgi / talimat / özet). Ajan `memory_save` ile kalıcı bilgi kaydeder; kullanıcı Ayarlar → Hafıza'dan ekler, düzenler, siler. Hafıza sistem istemine eklenir. Oturum (konuşma) ile proje (kalıcı bilgi) ayrıdır; sıkıştırma özetleri oturuma aittir.
- **Bağlam sıkıştırma:** Konuşma bağlam bütçesinin ayarlanan oranını (varsayılan %70) aşınca eski turlar LLM ile özetlenir (`meta.summary`), son 2 tur korunur. Üst çubuktaki "Sıkıştır" düğmesiyle elle de yapılabilir. Özet sohbette ayraç olarak görünür.
- **Akıllı bağlam:** Kullanıcı mesajındaki anahtar kelimelerle dosya adları ve içerikleri puanlanır; en ilgili dosyalar istemde önerilir (süre ve dosya sınırlı).
- **MCP:** stdio ve Streamable HTTP sunucuları (`@modelcontextprotocol/sdk`). Ayarlar → MCP'de sunucu ekleme, durum, araç listesi, yeniden bağlanma. Araçlar `mcp__<sunucu>__<araç>` adıyla Agent Runtime'a kaydedilir, girdileri sunucunun JSON şemasıyla (ajv) doğrulanır. Ortam değişkeni/başlık sırları DPAPI ile şifreli saklanır, modele gönderilmez.

## Aşama 8'de yapılanlar
- **Paketleme:** electron-builder NSIS (kullanıcı başına, klasör seçilebilir, masaüstü/Başlat kısayolu, simge). node-pty N-API prebuild'leri asar dışında; kaynak kod, diğer platform ikilileri ve `.pdb` dosyaları pakete girmez. Yeniden derleme yok (`npmRebuild: false`). Installer ≈122 MB.
- **Paketli uygulama doğrulaması:** E2E `--packaged` / `CP_E2E_EXE` ile paketlenmiş exe'yi başlatır. node-pty, UI Automation, playwright-core (asar içinden) ve MCP paketli uygulamada çalıştı. Sessiz kurulum (`/S /D=`) → kurulu exe'de E2E 23/23 → sessiz kaldırma; dosyalar, kısayollar ve kayıt defteri girdisi temizlendi.
- **E2E'ye tarayıcı adımı:** ajan yerel bir sayfayı Playwright ile açıp okur (kabul testi 13 kapsamında).
- **Canlı model testi:** `npm run test:live` çalışan Ollama/LM Studio'daki gerçek modelle kabul testleri 2 ve 3'ü dener; motor yoksa atlar. Düzenek sahte sunucuyla doğrulandı.
- **Sertleştirme:** paketli uygulamada `ELECTRON_RENDERER_URL` yok sayılır, geliştirmede yalnızca localhost kabul edilir (ortam değişkeniyle pencere başka bir sayfaya yönlendirilemez).
- README kullanıcı kurulumu, model kurulumu, test komutları, veri konumları ve kabul testi tablosuyla yeniden yazıldı.

## Aşama 9.0'da yapılanlar (Ajan Yönetim Merkezi + Token Usage Engine + Cost Calculation Engine)
- **Ajan kayıtları (migration 6):** her ana görev ve alt ajan `agents` tablosunda; durumlar (Queued, Planning, Running, Waiting for Tool, Waiting for Approval, Paused, Completed, Failed, Cancelled) yalnızca çalışma zamanının gerçek olaylarından güncellenir. Olaylar `agent_events`'e yazılır ve `agents:event` kanalıyla canlı aktarılır. "Sonraki işlem" yalnızca plan adımından gelir; yoksa "—".
- **Alt ajan denetimi:** her alt ajanın kendi AbortController'ı var. Alt ajan iptali kardeşlerini ve ana ajanı iptal etmez; ana ajan iptal raporunu araç sonucu olarak alır. Ana görev iptal edilince tüm alt ajanlar da iptal edilir; kayıtları, olayları ve o ana kadarki kullanım/maliyet korunur. Pause/Resume tek ajan veya tüm görev için; Retry başarısız/iptal ajanı aynı görevle yeni kayıt (`retry_of`) olarak çalıştırır.
- **Usage Engine:** her LLM çağrısı (ajan adımı, bağlam sıkıştırma, hata/iptal dahil) için tek `usage_records` satırı: input/output/cached/cache write/reasoning/total token, generation id, istek/yanıt zamanı, kaynak. Sağlayıcı token bildirmezse **tahmin üretilmez** (`unavailable`).
- **Cost Engine:** yerel → $0; sağlayıcının bildirdiği `usage.cost` → öncelikli; ücretsiz model → $0; aksi halde katalog fiyatı (önbellek okuma/yazma fiyatı dahil). Önbellek fiyatı eksikse "tahmini"; yönlendirici/fiyatsız modelde maliyet uydurulmaz (NULL). Fiyatlar `model_pricing` anlık görüntüsü olarak saklanır; geçmiş maliyetler eski fiyatla korunur.
- **Bütçeler:** oturum/proje/ajan başına/günlük; bulut maliyet, bulut token ve ayrı yerel token sınırı. Uyarı eşiğinde bir kez uyarı; aşılınca yeni model çağrısı ve alt ajan görevlendirmesi onaysız yapılmaz (Devam et / Durdur). Sürmekte olan çağrı kesilmez.
- **Arayüz:** kenar çubuğunda "Ajanlar": hiyerarşik ajan listesi, durum grupları, filtreler (proje, oturum, tarih, sağlayıcı, model, ajan tipi, durum), detay paneli (görev, talimat, canlı geçmiş, dosyalar, araç çağrıları, terminal çıktısı, hatalar, token/maliyet, SVG hiyerarşi), kullanım panosu (kartlar + SVG grafikler, grafik kütüphanesi eklenmedi), bütçeler.
- Testler: `tests/agent-center.test.ts` (18), E2E'ye Ajan Yönetim Merkezi adımı (24 adım).

## Aşama 9.1'de yapılanlar (Model Performance Intelligence)
- `computePerformance`: yalnızca sonuçlanmış gerçek ajan kayıtları, araç çağrıları ve kullanım kayıtlarından model başına (ve görev kategorisine göre) tamamlanan/başarısız görev, başarı oranı (iptaller hariç), test başarı oranı (test komutu tanıma), tool call başarı oranı (reddedilen/iptal edilen çağrılar hariç), ortalama süre, ortalama giriş/çıkış tokenı (yalnızca token bildirilen görevler), önbellek isabet oranı (yalnızca önbellek bilgisi bildiren çağrılar), ortalama maliyet, tamamlanan görev başına maliyet (bilinmeyen maliyet varsa null), tekrar deneme sayısı. Veri yoksa değer null; tahmin yapılmaz.
- Görev kategorisi (Software Architecture … Computer Use) ajan oluşturulurken açıklanabilir anahtar sözcük kurallarıyla atanır; belirlenemezse boş kalır. Tarayıcı/masaüstü aracı kullanılırsa kategori Browser Automation / Computer Use olur.
- "Model Performansı" ekranı: en başarılı / en ekonomik / en hızlı / en iyi tool calling (örneklem eşikleriyle), model karşılaştırma tablosu, görev türüne göre en iyi model, maliyet/başarı dağılım grafiği (SVG).
- Kontrollü benchmark: salt okunur görevler (araştırma/inceleme rolü araçları; yazma ve komut yok) seçilen modellerle ayrı oturumlarda sırayla çalışır; kullanım `benchmark` amacıyla kaydedilir. Bulut modelde ücretli kullanım/veri paylaşımı onayı ve bütçe sınırı zorunlu; fiyatı denetlenemeyen bulut modeli kabul edilmez; bütçe aşılınca kalan görevler atlanır.
- Testler: `tests/performance.test.ts` (5), E2E'ye Model Performansı + yerel benchmark adımı (25 adım).

## Aşama 9.2'de yapılanlar (Claude Agent arka ucu — API anahtarıyla, abonelik kapalı)
- Resmi Claude Code CLI algılanır (PATH veya kullanıcı klasöründeki `.local/bin/claude.exe`), sürüm (`--version`) ve giriş durumu (`claude auth status` JSON'undan yalnızca loggedIn/authMethod/apiProvider) gösterilir; kurulu değilse resmi kurulum bağlantısı. Resmi giriş akışı (`claude auth login --console`) ayrı konsolda açılabilir; CodePartner bu akışın çıktısını okumaz.
- **Abonelik modu devre dışı** ve nedeni arayüzde yazılı (Agent SDK dokümanı: önceden onaysız üçüncü taraf ürünler claude.ai girişini/abonelik limitlerini sunamaz). Görevler yalnızca Anthropic API anahtarıyla (DPAPI şifreli, `provider:anthropic`) ve `--bare` modunda çalışır; `--bare` OAuth kimlik bilgilerini ve anahtar zincirini okumaz. Alt sürece Anthropic/Claude ile başlayan diğer ortam değişkenleri (OAuth token, auth token, base URL) aktarılmaz.
- Yalnızca resmi dokümandaki bayraklar: `--bare -p --output-format stream-json --verbose --include-partial-messages --no-session-persistence --permission-mode --tools [--permission-prompts none (≥2.1.259)] [--max-turns] [--model] [--append-system-prompt] [--max-budget-usd]`. Çalışma dizini proje kökü; iptal süreç ağacını sonlandırır.
- Alt ajan arka ucu rol başına seçilir (ör. kod ajanı Claude Agent, araştırma yerel Gemma); ilk seçimde bulut veri paylaşımı onayı zorunlu. İzin eşlemesi muhafazakâr: Bash hiçbir modda verilmez, Ask modunda ve yazmayan rollerde yalnızca Read/Grep/Glob (`dontAsk`), Auto/Bypass + kod rolünde Edit/Write (`acceptEdits`, öncesinde Git checkpoint). `bypassPermissions` asla.
- stream-json olayları ajan olaylarına (ToolCallStarted/Completed, FileRead/FileChanged, model) dönüştürülür; CLI'ın iç alt ajanları ayrı ajan olarak uydurulmaz. Kullanım `result` mesajından (model başına) kaydedilir: giriş = input + cache read + cache write; maliyet CLI'ın istemci tarafı tahmini olduğu için `estimated`. Kalan bütçe `--max-budget-usd` olarak verilir.
- Testler: `tests/claude-agent.test.ts` (12, sahte CLI `tests/fixtures/fake-claude.mjs` + gerçek CLI algılama), E2E'ye Claude Agent ayar adımı (26 adım).

## Aşama 9.3'te yapılanlar (Sağlayıcı prompt önbelleği)
- `planCache` yalnızca OpenRouter dokümanında belgelenen yöntemleri kullanır: Anthropic modellerinde istek düzeyinde `cache_control` (5 dk; agresif modda `ttl: '1h'`), Gemini/Qwen'de sistem istemine açık kırılma noktası, OpenAI/DeepSeek/Grok/Moonshot/Groq/Z.AI'de parametresiz otomatik önbellek. Belgelenmemiş modellere, yerel ve özel sağlayıcılara önbellek parametresi gönderilmez. Belgelenen en küçük önek altında yazılmaz.
- Yapışkan yönlendirme: OpenRouter isteklerinde ajan/oturum başına sabit `session_id` (`cp-<oturum>`); alt ajanlar kendi oturum kimliğini taşır.
- İstem sırası: sabit sistem → araç tanımları (metin protokolü) → proje talimatları → sabit proje bağlamı (kök listesi, hafıza) → geçmiş → güncel istek (+ isteğe özgü ilgili dosyalar) → araç çıktıları. İlgili dosyalar artık sistem istemine girmez; aynı projede farklı görevlerde sistem öneki birebir aynıdır.
- Modlar: Otomatik (tek seferlik kısa istekte yazma kapalı), Agresif (her uygun istekte, 1 sa TTL; Claude Agent'ta `ENABLE_PROMPT_CACHING_1H`), Kapalı (hiçbir önbellek alanı ve session_id yok).
- Migration 7: `usage_records.cache_strategy`, `cache_ttl`. Analitik: giriş / önbellek okuma / yazma / önbelleksiz token, normal/yazma/okuma maliyeti, tasarruf (karşı olgusal − gerçekleşen, yazma primi düşülür), isabet oranı, strateji/TTL dağılımı. Önbellek fiyatı katalogda yoksa yalnızca Anthropic çarpanlarıyla tahmini; fiyat yoksa bilinmiyor. TTL maliyet karşılaştırma hesaplayıcısı.
- Testler: `tests/prompt-cache.test.ts` (8, gerçek HTTP gövdesi doğrulaması dahil), E2E'ye önbellek adımı (27 adım).

## Aşama 9.4'te yapılanlar (Yerel bağlam önbelleği + yanıt önbelleği)
- **Bağlam önbelleği (migration 8, `file_context_cache`):** ilgili dosya seçimi dosyaların terim dizinini kullanır. Boyut ve mtime değişmediyse dosya okunmaz; mtime değişip SHA-256 aynıysa yeniden dizinlenmez; içerik değişince kayıt geçersiz kılınır. Silinen dosya kayıtları temizlenebilir. Yalnızca yereldir.
- **Yanıt önbelleği (`response_cache`, varsayılan kapalı):** yalnızca güvenli, deterministik, salt okunur çağrılar — sıcaklık 0 iken araştırma/inceleme alt ajanları ve araçsız sohbet. Ana ajan, kod ve test ajanları (dosya/terminal/tarayıcı/bilgisayar araçları) ve Claude Agent asla. Anahtar: sağlayıcı + model + mesajlar (araç kimlikleri normalleştirilmiş) + araç tanımları + sıcaklık + proje anlık görüntüsü (Git HEAD + `git status --porcelain` + değişen dosyaların boyut/mtime'ı; Git yoksa dosya özeti). Yeniden oynatılan araç çağrıları yeni kimlik alır ve araçlar yine gerçekten çalışır. İsabetler `usage_source='cache'`, maliyet $0, token NULL olarak kaydedilir; prompt önbelleği analitiğine girmez, ayrı istatistik (kaçınılan token/maliyet) tutulur. En fazla 500 kayıt, 7 gün.
- Testler: `tests/local-cache.test.ts` (7), E2E önbellek adımında bağlam önbelleği istatistiği.

## Aşama 9.5'te yapılanlar (Intelligent Model Router)
- `routeModel`: adayları kullanılabilirlik, tool calling, vision, bağlam penceresi (mevcut geçmiş + görev sığmalı), gizlilik tercihi ve kullanıcının görev başına maliyet sınırıyla (fiyatı bilinmeyen bulut model sınır varken elenir) eler; kalanları gerçek geçmiş başarı (görev türü, yoksa genel; veri yoksa nötr), tool calling başarısı, göreli maliyet, gecikme, tercih/mevcut model sürekliliği ve yetenek uyumuyla puanlar. Her aday için gerekçeler ve tahmini maliyet döner.
- Modlar: Manuel / Öneri (yazarken önerilen model ve "Uygula"; buluta geçişte mevcut veri paylaşımı onay diyaloğu) / Otomatik (görev başlarken öneri aynı gizlilik sınıfındaysa uygulanır: yerel→yerel veya aynı bulut sağlayıcısı). **Yerelden buluta otomatik geçiş yok** — bulut önerisi `route` olayıyla bildirilir, `cloudAck` akışı korunur.
- Model değişince geçmiş yeni modelin bağlam penceresine göre kurulur; ajan kaydı ve kullanım kayıtları gerçekten kullanılan modelle yazılır.
- Testler: `tests/router.test.ts` (7), E2E'ye yönlendirici adımı.

## Aşama 9.6'da yapılanlar (Unified Cost Dashboard)
- "Ajanlar → Kullanım ve maliyet" panosuna birleşik görünüm: toplam API maliyeti ve kaynaklarına göre dökümü (sağlayıcının bildirdiği / fiyat tablosundan hesaplanan / tahmini / bilinmeyen çağrı), Claude aboneliği ("Kullanılmıyor — abonelik modu devre dışı"; uydurma kullanım yok), Claude Agent (API) çalıştırmaları ve CLI tahmini maliyeti, yerel model çağrı sayısı ve tokenları ($0 API; donanım hariç), giriş token dökümü (normal / önbellek okuma / önbellek yazma / çıkış), önbellek tasarrufu (gerçek önbellek fiyatıyla ve tahmini ayrı), yanıt önbelleği isabetleri ve kaçınılan maliyet, en ekonomik model, görev türüne göre en başarılı model.
- Tüm sayılar `usage_records`'tan tek geçişte türetilir; birleşik toplam = oturum toplamı = kök ajanın alt ağaç toplamı (çift sayım yok, testle doğrulandı). Her kayıt fiyat anlık görüntüsüne (`pricing_id`) bağlıdır; fiyat değişse de geçmiş maliyet değişmez, kullanılan fiyat sürümü sayısı gösterilir.
- Testler: `tests/unified-cost.test.ts` (3), E2E'ye birleşik maliyet adımı.

## Aşama 9.7'de yapılanlar (Üretim sertleştirmesi ve gerçek sağlayıcı doğrulaması)
- **Claude Code izin köprüsü:** Claude Agent → CodePartner MCP Tool Bridge (127.0.0.1, görev başına belirteç) → `runTool` → Zod → Permission Engine → dosya kilidi → araç yürütme. CLI yerleşik araçları `--tools ""` ile kapalı, yalnızca `mcp__codepartner__*` izinli (`dontAsk`). Ask modunda onay CodePartner arayüzünde istenir.
- **Kapatılan açık:** proje `.claude/settings.json` `env` bloğu (ör. `ANTHROPIC_BASE_URL` ile anahtar yönlendirme) `claude -p`'de `--bare` ile bile uygulanıyordu; artık `--setting-sources user`, kancalar kapalı, `--strict-mcp-config`.
- **Denetim günlükleri (migration 9):** `file_changes` ajan kimliği ve önceki/yeni içerik SHA-256'sı; `command_log` (komut, çalışma dizini, çıkış kodu, zaman aşımı/iptal, çıktı). Yerleşik ajan için de geçerli.
- **Abonelik/API ayrımı:** iki ayrı seçenek; abonelik yalnızca uygunluk kontrolüyle (Anthropic imzalı ikili, kullanıcının resmi girişi, Ticari Koşullar ve bireysel kullanım beyanı); abonelik kullanımı `cost_source = subscription` ($0 API) ile ayrı raporlanır.
- **Önbellek eşiği düzeltmesi:** `minCacheTokens` model başına doküman değerleri (Haiku 5.5/Opus 5.5/Sonnet 5.5 512; Opus 4.7 2048; Opus 4.6/Haiku 4.5 4096).
- **Gerçek sağlayıcı test düzeneği:** `npm run test:real -- openrouter|cache|anthropic|claude|all` (bütçe ön kontrolü, anahtar yalnızca ortamdan).
- **Hesap kullanımı paneli** (Ajan Yönetim Merkezi → Kullanım ve maliyet): OpenRouter `GET /key` ile bugün/hafta/ay/toplam kullanım, anahtar limiti ve kalan (tüm uygulamalar; hesap bakiyesi `/credits` yönetim anahtarı istediği için yok). Claude aboneliği: kota (5 saatlik oturum, haftalık, durum, sıfırlanma) Claude Code'un kendi `rate_limit_event` çıktısından son gözlenen değer (OAuth token okunmaz, ek istek yok; yalnızca CodePartner abonelikle görev çalıştırınca güncellenir) ve CodePartner'ın abonelikten payı (son 5 saat/7 gün/toplam); resmi kullanım sayfası bağlantısı. Birleşik panodaki abonelik kutusu artık ayara göre (önceden her zaman "Kullanılmıyor").
- **Paketleme:** 0.2.0 installer; `tests/e2e/upgrade.e2e.mts` ile 0.1.0 → 0.2.0 yükseltme, migration, ayar/veri korunması, paneller, yeniden açma ve kaldırma.

## 0.4.0 kurulum dosyası (Aşama 10.5.1)
- `release/CodePartner-Setup-0.4.0.exe` (imzasız, ≈122 MiB, otomatik güncelleme yok): Aşama 10.5 (akıllı model yönlendirici, uzman model seçimi) dahil.
- Doğrulama: birim 357/357, E2E 40/40; yükseltme 0.3.0 → 0.4.0 **9/9** (şema 11 → 12); temiz kurulum ve **kurulu 0.4.0 exe'de tam E2E 40/40**; sessiz kaldırma temiz.
- Gerçek sağlayıcı: Gemma Orchestrator 10 PASS / 1 FAIL (S10 plan onayı, kararsız zaman aşımı) / 1 NOT TESTED; yönlendirici R1–R3 PASS, R5 FAIL (OpenRouter hesap veri politikası `:free` modeli engelledi; yönlendirici bunu ayırt etmiyor). Ayrıntı: `CODEPARTNER_PHASE_10_5_1_REPORT.md`.
- Kimlik denetimi: ortamdaki `OPENROUTER_API_KEY` bir yer tutucu; uygulama anahtarı yalnızca şifreli depodan okur; 9.7 testlerindeki anahtar gizli istemden geldi.

## 0.3.0 kurulum dosyası
- `release/CodePartner-Setup-0.3.0.exe` (imzasız, ≈128 MB): Aşama 10.1 (model yöneticisi, Türkçe ses, sesli okuma), 10.2 (görsel üretimi), 10.3 (anlatımlı video) ve 10.4 (Merkezi AI Orchestrator) dahil. Ses ve görsel çalışma ortamları kurulum dosyasında yok, uygulama içinden "Kur" ile indirilir.
- Doğrulama: birim 327/327; yükseltme 0.2.1 → 0.3.0 **9/9** (şema 10 → 11, ayarlar, şifreli anahtar ve veriler korunur, kaldırmada kullanıcı verisi kalır); **kurulu 0.3.0 exe'de tam E2E 39/39** (gerçek ses, görsel ve video adımları dahil); sessiz kaldırma sonrası exe, kayıt defteri girdisi ve masaüstü kısayolu yok.
- Test düzeltmesi: yükseltme testi yeni sürümün şema değişikliği getirmesini zorunlu tutmuyor (eşit şemaya izin var, eski şema yeniden büyük olamaz).

## 0.2.1'de yapılanlar
- **Oturum dallandırma:** oturum menüsünden tamamı veya asistan yanıtındaki "Buradan dallandır" ile o noktaya kadar; araç çağrısı kesim noktasında sonuçları da alınır, sıkıştırma özeti eşlenir; kullanım/ajan kayıtları ve checkpoint'ler kopyalanmaz, "İzinleri atla" devredilmez, ajan çalışırken dallandırılamaz. Onay penceresi dosyaların ortak olduğunu uyarır. Dal kenar çubuğunda kaynağın altında (migration 10).
- **Sabitleme ve arşiv:** "Sabitlenmiş sohbetler" bölümü; katlanır "Arşiv" bölümü.
- **Hesap kullanımı paneli**, **dile duyarlı token tahmini**, abonelik gerekçe metni temizliği (ayrıntı: 9.7 raporu §9–§10).
- **Installer 0.2.1:** yükseltme testi sürüm/şema bağımsız hale getirildi; 0.1.0 → 0.2.1 ve 0.2.0 → 0.2.1 doğrulandı.
- **Sonraki adım adayı:** dala ayrı dosya alanı (her dal için ayrı git worktree); şu an dallar aynı proje klasöründe çalışır.

## Aşama 10.0–10.1'de yapılanlar
- **10.0 sistem denetimi:** donanım/yazılım ve yerel model envanteri, aday modeller (`docs/MODEL_INVENTORY.md`, `docs/LOCAL_AI_ENVIRONMENT.md`, `docs/PHASE10_READINESS.md`, `docs/RECOMMENDED_MODEL_INSTALLATIONS.md`). Kullanıcı onayıyla FFmpeg 9.0.2, Ollama 0.40.16 ve `gemma4:12b` kuruldu; gerçek model doğrulaması 15 PASS / 0 FAIL / 3 NOT TESTED.
- **10.1 yerel model yöneticisi:** GPU/VRAM izleme ve VRAM planı, Ollama indirme (NDJSON ilerleme, iptal), yükle/boşalt, adı yazılarak silme (Ayarlar → Yerel modeller).
- **10.1 Türkçe ses:** EMA Lightning + Ahenk Cep (7 duygu stili) ayrı Python ortamında yardımcı süreç; CPU torch; sabit sürüm/revizyonlar; uygulama içi kurulum; ajan aracı `text_to_speech` (yalnızca açıkken, proje içinde yeni .wav); önizleme. Ayrıntı: `CODEPARTNER_PHASE_10_1_REPORT.md`.
- **10.1 sohbette sesli okuma:** yanıt altında "Sesli oku"/"Durdur", markdown → konuşulabilir metin, cümle parçalarıyla akışlı oynatma, isteğe bağlı otomatik okuma.
- **10.2 görsel üretimi:** ComfyUI v0.45.4 ayrı süreç (127.0.0.1, özel düğüm yok, boşta kapanır) + Z-Image Turbo int8/fp8 (sabit revizyon, SHA-256), CUDA torch doğrulamalı uygulama içi kurulum, `generate_image` aracı, VRAM yetmezse Ollama modelini boşaltma. Ayrıntı: `CODEPARTNER_PHASE_10_2_REPORT.md`.
- **10.3 anlatımlı video:** FFmpeg bulucu (PATH, kayıt defteri, winget), sahne klibi (Ken Burns, solma), concat ve altyazı yakma (+ .srt), video servisi (görsel/ses/klip/birleştirme, iptal), `create_video` (araca özel 30 dk süre sınırı), Ayarlar → Video üretimi (sahne düzenleyici). Ayrıntı: `CODEPARTNER_PHASE_10_3_REPORT.md`.
- **10.4 Merkezi AI Orchestrator** (şartnamede "Phase 10.1"): merkezi model (sağlayıcılardan dinamik liste + Claude Code CLI, görev başında anlık görüntü), 17 kategorili sezgisel analiz, yetenek kaydı (kurulu olmayan yetenek kullanılabilir gösterilmez), JSON plan + doğrulama, plan onayı (onay bekle / otomatik), DAG dispatcher (bağımlılık, eşzamanlılık, ajan yeniden kullanımı, `creative` rolü), derinlik/ajan/eşzamanlılık sınırları (spawn_subagent dahil), merkezi/alt ajan kullanım ayrımı ve görev bütçesi, sentez + kalite kontrolü, migration 11. Varsayılan kapalı. Ayrıntı: `CODEPARTNER_PHASE_10_4_REPORT.md`.
- **10.5 Akıllı Model Yönlendirici ve Uzman Model Seçimi** (şartnamede "Phase 10.2"): Model Yetenek Kaydı (tüm sağlayıcılar + Claude Agent + kurulu yerel medya motorları; her yetenek kaynak etiketli: Provider/Documentation/Benchmark Verified, User Configured, Inferred, Unknown; fiyatlar dinamik), 25 kategorili görev analizi (SOFTWARE/CREATIVE/RESEARCH/MULTIMODAL), ağırlıklı ve ayarlanabilir seçim motoru (zorunlu yetenek → bütçe → puan), 9 rol profili, rol sabitleme ve görev başına manuel seçim, bütçe (asla aşılmaz; düşürmede kalite farkı + bölme önerisi + onay), kurallı sağlayıcı yedeği, karar kaydı (migration 12, gerçek kullanım usage_records'tan), görev kartında açıklama ve Ajan Merkezi'nde seçim kaynağı. Yalnızca orchestrator açıkken devreye girer. Ayrıntı: `CODEPARTNER_PHASE_10_5_REPORT.md`.
- **10.6 Birleşik Çalışma Modları** (Manual / Intelligent / Free): üst menüde mod seçici ve panel; mod görev başında anlık görüntü (çalışan görev başka moda/modele taşınmaz; kullanıcı onayıyla durdur-yeniden başlat); kapsam oturum → proje → genel (migration 13: `sessions/projects.operating_mode`, `run_modes`, `cost_guard_events`). Manual: tek model (merkezi model, planlayıcı önerisi, görev başına yönlendirme, Claude arka ucu ve sağlayıcı yedeği devre dışı; eksik yetenekte bilgilendirme). Intelligent: Orchestrator + yönlendirici (10.4/10.5). Free: `FreeModeGuard` main süreçte tek LLM geçiş noktasında (`modelStream`), Claude CLI başlatılmadan önce, medya üretiminden önce ve MCP aracında; OpenRouter'da katalog + tüm uç noktaların tüm fiyat alanları $0 (ada güvenilmez; -1/eksik/yönlendirici reddedilir) ve sunucu tarafı `provider.max_price = 0`; çağrı sonrası $0'dan farklı maliyet ihlal olarak kaydedilir; seçim önce yerel, sonra (izin + onayla) doğrulanmış $0 bulut; uygun model yoksa şartnamedeki mesajla durur. Ücretsiz katalog paneli, Ajan Merkezi'nde mod rozeti ve gerçekten çağrılan modeller, mod bazında maliyet (bilinmeyen maliyet ayrı sayılır). Ayrıntı: `CODEPARTNER_PHASE_10_6_REPORT.md`.
- **10.7 GPU Kaynak Yöneticisi ve Akıllı Model Zamanlayıcı:** `src/main/resources/` — `HardwareMonitor` (nvidia-smi: kullanım, VRAM, sıcaklık, güç; CPU kullanımı; CPU sıcaklığı yalnızca ACPI termal bölgesi okunabiliyorsa; RAM, disk; Ollama/ComfyUI/TTS/FFmpeg süreçleri PowerShell `Get-Process` ile — süreç başına VRAM WDDM'de verilmediği için null), `vram.ts` (GGUF boyutu + `/api/show` mimarisinden KV önbelleği — kayan pencere dahil — + çalışma payı; ölçüm: yükleme öncesi/sonrası GPU farkı, kalıcı; yetersizlikte öneriler: boştaki modeli boşalt, sıraya al, bağlamı düşür, düşük niceleme, kurulu küçük model — model kendiliğinden değiştirilmez), `WorkloadScheduler` (öncelik sınıfları kullanıcı sıralı; GPU işleri VRAM hedefi + eşzamanlı model sınırı, öndeki GPU işi atlanamaz; TTS/FFmpeg GPU kuyruğuna girmez; bekletme yalnızca bizim işlerimiz yer açacaksa — yoksa uyarıyla başlar; iptal, hata sonrası serbest bırakma, kapanış), `ResourceManager` (yaşam döngüsü, görev öncesi yükleme, keep-alive/sabitleme, aktif görevli modeli boşaltmama, ComfyUI `/queue`–`/free`–iptalde kuyruktan silme–OOM'da tek yeniden deneme, güvenli kapanış). Tüm LLM çağrıları Free Mode denetiminden sonra `modelStream`'de kaynak yöneticisinden geçer. Arayüz: Kaynaklar paneli + Ayarlar → Kaynak yönetimi. Ayrıntı: `CODEPARTNER_PHASE_10_7_REPORT.md`.
- **0.5.0 (10.7 sonrası kullanıcı istekleri):** yönlendiricide OpenRouter hesap politikası engeli ve bütçe içi yedek; sohbet içi plan kartı/etkinlik satırı/`ask_user` soru kartı; Claude Code oturum modeli (CLI takma adları, sürüm adları canlı katalogdan); klasör soran Yeni sohbet; `--open-folder` + HKCU Gezgin menüsü (kaldırıcı temizler, yükseltmede korur); proje `.mcp.json` (onaylı, araçlar proje kapsamlı) ve `/mcp`; bildirimler (`Notifier`); Skills (`use_skill`) ve özel komutlar (`/` menüsü); `run_command` canlı çıktısı; `CLAUDE.md`; model seçici bölümleri; kenar çubuğu Tümü/durum göstergeleri. Ayrıntı: `CODEPARTNER_RELEASE_0_5_0_REPORT.md`.
- **10.8 Creative Skills Integration & Capability Registry:** `src/main/creative/` — `CreativeRegistry` (keşif önbelleği, bağımlılık/kullanılabilirlik, etkinleştirme, derin sağlık kontrolü, kaynak kapısı `gateCreative`, istatistik ve son hata kalıcı, hata yalıtımı, iptal), standart `CreativeAdapter` arayüzü (discover/schema/risk/precheck/run/deepCheck/readStyle) ve kabuksuz süreç çalıştırıcı (iptalde süreç ağacı sonlandırılır). Adaptörler: `mg-styles` (hazırlık alanı `films/_codepartner`, iş sonunda silinir), `lemo-opuscar` (film proje klasöründe kalır), `z-image` (mevcut ImageContext + ComfyUI kapısı), `composition-analysis` (vision eki). Entegre edilmeyenler `discovered.ts`'te nedenleriyle. `select.ts` yönlendirici (görev uyumu, VRAM, süre, maliyet; Manual seçim değişmez; Free yalnızca ücretsiz+yerel). Araçlar `creative_catalog` / `creative_run`; `FreeModeGuard.assertCreative`; orchestrator'a 6 yaratıcı kategori ve kayıttan beslenen 8 yetenek. Arayüz: Creative Studio + Ajan Merkezi sekmesi. Ayrıntı: `CODEPARTNER_PHASE_10_8_REPORT.md`.
- **Sonraki adım adayları:** ComfyUI img2img/inpaint iş akışı (görsel düzenleme, stil dönüştürme), Lemo-Opuscar ses/miks katmanı (Türkçe anlatım CodePartner TTS ile), fon müziği ve geçiş efektleri, Ahenk Cep'in tarayıcı (ONNX/WebGPU) sürümü.

## Bilinen sınırlamalar / sonraki adımlar
- **Aşama 9 gerçek sağlayıcı doğrulaması kısmen yapıldı:** Aşama 9'da sahte sağlayıcıyla test edilen OpenRouter yolu (streaming, token, maliyet, tool calling, metadata, hata durumları) ve prompt önbelleği (gerçek cache write → read, sağlayıcının bildirdiği indirim) 9.7'de gerçek OpenRouter ile PASS. Gerçek Claude Code görevi (köprü, izin denetimi, değişiklik günlüğü, iptal) kullanıcının aboneliğiyle PASS. Gerçek Anthropic API, Claude Code'un API anahtarı yolu, yönlendirici/benchmark'ın gerçek modellerle çalıştırılması ve yerel model hâlâ doğrulanmadı. Ayrıntı: `CODEPARTNER_PHASE_9_REPORT.md`, `CODEPARTNER_PHASE_9_7_REPORT.md`.
- **Claude Agent:** 9.7'den beri CLI'ın yerleşik araçları kapalıdır; dosya/terminal/Git işlemleri CodePartner MCP köprüsü ve izin motorundan geçer, değişiklik günlüğüne ve dosya kilitlerine tabidir. Kalan sınırlar: kullanım çağrı başına değil CLI çalıştırması (model) başına kaydedilir; API anahtarı modunda maliyet CLI'ın istemci tarafı tahminidir; abonelik modunda kullanıcının `~/.claude` yapılandırması (skill/plugin/CLAUDE.md) yüklenir (ayrıntı: 9.7 raporu §1).
- **Token sayımı:** yalnızca sağlayıcının bildirdiği değerler kaydedilir; yerleşik bir tokenizer yok (`estimated` kaynağı tanımlı ama kullanılmıyor). Bağlam bütçesi, sıkıştırma, önbellek eşiği ve bağlam göstergesi dile duyarlı bir tahminci kullanır (`src/shared/token-estimate.ts`; Türkçe önekte gerçek ölçüme ≈%4 yakın, eski karakter/4 yarı yarıya düşüktü); tek bir modelle ayarlandığı için ±%20 sapma beklenir.
- **Görev kategorisi** anahtar sözcük kurallarıyla atanır; yanlış sınıflandırma olabilir, belirlenemezse boş kalır.
- **Yanıt önbelleği** yalnızca sıcaklık 0'da devreye girer (varsayılan sıcaklık 0.2 ve ayar varsayılan kapalı).
- **Benchmark oturumları** kenar çubuğunda "[Benchmark]" önekiyle normal oturum olarak görünür.
- **Uygulama içi model indirme/silme yalnızca Ollama için** (Aşama 10.1); LM Studio modelleri kendi arayüzünden yönetilir.
- **Installer imzasız**, otomatik güncelleme yok.
- **Gerçek yerel model:** Gemma 4 12B (Ollama) ile 8.1 doğrulaması 15 PASS / 0 FAIL / 3 NOT TESTED; hız ölçümleri GPU başka uygulamayla paylaşıldığı için yeniden alınmalı.
- **Ollama bağlam uzunluğu:** OpenAI uyumlu uç nokta `num_ctx` kabul etmez; Ollama'nın varsayılan bağlamı küçükse uzun araç tanımları kırpılabilir. Aşama 2 devamında Ollama yerel `/api/chat` istemcisi + `num_ctx` ayarı eklenecek.
- Komut sınıflandırıcı desen tabanlı bir güvenlik ağıdır, kum havuzu değildir: Bypass modunda tanınmayan bir komutun proje dışında yan etkisi olabilir. Yasaklı dizin kontrolü dosya araçlarında kesin, komutlarda yalnızca çalışma klasörü düzeyindedir.
- Git checkpoint izlenmeyen (untracked) dosyaları içermez; onlar değişiklik günlüğüyle geri alınır.
- Masaüstü otomasyonu UIA desteği zayıf uygulamalarda (bazı oyunlar, özel çizimli arayüzler) yalnızca koordinat tıklamasıyla çalışabilir. Klavye/fare olayları odaktaki pencereye gider; kullanıcı aynı anda bilgisayarı kullanırsa çakışabilir.
- `.gitignore` yalnızca proje kökündeki dosyadan okunur (alt klasör `.gitignore` dosyaları henüz yok).
- `list_processes` yalnızca CodePartner'ın yönettiği terminalleri listeler (işletim sistemi süreç listesi değil).
- Akıllı bağlam anahtar kelime puanlamasıdır; gömme (embedding) tabanlı anlamsal arama yok.
- MCP: yalnızca araçlar desteklenir (resources/prompts/sampling yok). MCP sunucusu kullanıcının bilgisayarında süreç olarak çalışır; eklediğiniz sunucuya güvenmeniz gerekir — CodePartner yalnızca araç çağrılarını izin motorundan geçirir.
- Dosya kilitleri yalnızca CodePartner'ın dosya araçlarını kapsar; terminal komutlarıyla yapılan değişiklikleri kilitleyemez.

## Ertelenenler
- **Composer'da dosya/görsel ekleme**: vision desteğiyle birlikte (Aşama 6). Çalışmayan buton eklenmedi.
- **Açık tema**: yalnızca koyu tema var.

## Sıralama gerekçesi
- Güvenli IPC ve kalıcılık her şeyin temelidir → Aşama 1.
- Ajan döngüsü bir LLM'e ihtiyaç duyar → yerel sağlayıcılar (Aşama 2) ajandan (Aşama 3) önce.
- İzin motoru araçlarla birlikte tasarlanır ama Aşama 3'te "her şey için onay iste" varsayılanıyla başlar; Aşama 4'te modlar ve kurallar eklenir. Böylece hiçbir aşamada denetimsiz araç çalışmaz.
- Computer Use en riskli alandır; izin motoru olgunlaştıktan sonra eklenir.
