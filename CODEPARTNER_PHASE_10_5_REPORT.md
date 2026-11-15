# CodePartner — Aşama 10.5 Raporu: Akıllı Model Yönlendirici ve Uzman Model Seçimi

Tarih: 2026-11-15 · Dal: `main`

> **İsimlendirme notu:** Şartname bu işi "Phase 10.2 — Intelligent Model Router & Expert Model Selection" olarak adlandırıyor ve `CODEPARTNER_PHASE_10_2_REPORT.md` istiyor. 10.1–10.4 numaraları zaten kullanıldı (10.1 Türkçe ses, 10.2 görsel üretimi, 10.3 anlatımlı video, 10.4 Merkezi Orchestrator — şartnamedeki "Phase 10.1"). Var olan raporların üzerine yazılmadı; bu iş **Aşama 10.5** olarak adlandırıldı.

İşaretler: **PASS (mock)** betiklenmiş model yanıtlarıyla gerçek çalışma zamanında · **PASS (gerçek)** gerçek sağlayıcıyla · **NOT TESTED** / **FAIL** gerekçesiyle.

## 1. Mimari (mevcut yapının üzerine; yeniden yazma yok)

Agent Runtime, Orchestrator, Provider Layer, Usage/Cost Engine ve Model Performance Intelligence genişletildi; yeni kod `src/main/agent/routing/` altında.

```
orchestrator açık → analiz → plan (merkezi model) → plan doğrulama (10.4)
  └─ [10.5] her yürütülebilir plan görevi için (orchestrator-hooks.routeTasks):
       analyze.ts   kategori (25), zorunlu yetenekler, medya motoru, en düşük kalite kademesi, bağlam/çıktı tahmini
       select.ts    1) zorunlu yetenek · kullanılabilirlik · bağlam (kırpma yok) · gizlilik filtresi
                    2) bütçe filtresi (sınır asla aşılmaz; fiyatı bilinmeyen bulut modeli sınır varken elenir)
                    3) ağırlıklı puan (11 kriter, ayarlanabilir) → kademeyi karşılayanlar önce
                    4) manuel > sabit > otomatik; otomatik yalnızca yerel modeller veya merkezi modelin bulut sağlayıcısı
       service.ts   karar kaydı (migration 12 `routing_decisions`)
  → plan onayı (yönlendirici onay isterse "otomatik uygula" modunda da beklenir)
  → dağıtım: seçilen modelle alt ajan; sağlayıcı hatasında fallback.ts (kurallı yedek veya dur + seçenekler)
  → sonuç: karar durumu + ajan kimliği; gerçek kullanım usage_records'tan (çift sayım yok)
```

| Dosya | İçerik |
|---|---|
| `src/shared/routing-types.ts` | Kayıt, kategori, karar, ağırlık, ayar tipleri ve etiketler |
| `routing/registry.ts` | Model Yetenek Kaydı |
| `routing/analyze.ts` | Görev analizi |
| `routing/select.ts` | Seçim motoru, bütçe değerlendirmesi |
| `routing/profiles.ts` | 9 rol profili, sabitleme anahtarları |
| `routing/fallback.ts` | Sağlayıcı yedeği kuralları |
| `routing/service.ts` | `ModelRouter`: kayıt önbelleği, karar, bütçe hesabı, kayıt/okuma |
| `routing/orchestrator-hooks.ts` | Orchestrator kancaları, manuel değişiklik, merkezi model kararı |
| `persistence/routing-repo.ts` + migration 12 | Karar kaydı |
| `renderer/.../RoutingDetails.tsx`, `settings/RoutingSection.tsx` | Açıklanabilirlik ve ayarlar |

## 2. Şartname maddeleri

| # | Madde | Uygulama |
|---|---|---|
| 1 | Merkezi Model Capability Registry | `buildRegistry`: Ollama (`/api/show`), LM Studio (`/api/v0`), OpenRouter tam kataloğu, özel sağlayıcılar, Claude Agent (CLI) ve yerel medya motorları. Alanlar: provider/model ID, ad, aile, giriş/çıkış/önbellek fiyatı (USD/1M), bağlam, en fazla çıktı, tool calling, vision, reasoning, coding, architecture, research, image gen/edit, video gen, audio in/out, TTS, ASR, music, streaming, yerel/bulut, kullanılabilirlik (+ gerekçe), lisans |
| 1 | Kaynak etiketi | Her yetenek `{value, source, note}`: Provider Verified (sağlayıcı API'si), Model Documentation Verified (Claude Code, medya motorları), Benchmark Verified (yeterli örneklemli gerçek görev/benchmark verisi), User Configured (özel sağlayıcı beyanı, kullanıcı düzeltmesi), Inferred (açıkça işaretli çıkarım: ad, reasoning, fiyat/parametre → kademe), Unknown |
| 1 | Desteklenmeyen destekli gösterilmez; dinamik liste/fiyat | Bilinmeyen = `unknown` ("?"), asla "var" değil. Model kimliği koda sabitlenmez; fiyatlar sağlayıcıdan (OpenRouter `input/output_modalities` ve önbellek fiyatı dahil). Görsel/ses çıktılı bulut modelleri kayıtta görünür ama CodePartner bu çıktıyı işlemediği için **yalnızca öneri** |
| 1 | Yerel medya | Gerçekte kuruluysa: EMA Lightning ve Ahenk Cep (TTS; lisans Apache-2.0 / CC BY 4.0), Z-Image Turbo (ComfyUI; görsel düzenleme "yok"), anlatımlı video (FFmpeg; "metinden video modeli DEĞİL" notuyla). Müzik/ASR/ses efekti motoru yok |
| 2 | Görev analizi | Tür (25 kategori), karmaşıklık (10.4 tahmini + plan analizi), zorunlu yetenekler, bağlam ihtiyacı (zorunlu bağlam ve tahmini toplam ayrı), beklenen çıktı, araçlar, gizlilik, gecikme ve kalite tercihi, bütçe. Plan görevinde rol/yetenek kategori ipucudur |
| 2 | Desteklenmeyen üretim | Motor yoksa görev çalıştırılmaz; karar "yalnızca öneri" + kurulum ipucu/alternatif listesi (ör. müzik, ASR, görsel düzenleme, ses efekti) |
| 3 | Ağırlıklı, ayarlanabilir algoritma | Yetenek uyumu, kalite kademesi, gerçek görev başarısı (9.1), benchmark, maliyet (logaritmik göreli), bağlam yeterliliği, tool calling güvenilirliği, hız, kullanıcı tercihi, gizlilik, kullanılabilirlik. Ağırlıklar Ayarlar'dan; gecikme/kalite tercihi ağırlıkları kaydırır |
| 3 | Zorunlu yetenek maliyetten önce; ≥3 aday | Sert filtre puanlamadan önce; görsel motoru yalnızca `image_generation = yes` olan çalıştırılabilir girdilerden seçilir (ucuz LLM'ler "Görsel üretimi yapamaz" gerekçesiyle elenir). Uygun aday 3'ten azsa `candidateNote` dürüstçe söyler |
| 4 | Rol profilleri | Orchestrator, Senior Coder, Routine Coder, Researcher, Creative Director, Tester, Image/Video Generator, TTS. Fable 5.2 / Opus 5.5 / Sonnet 5.5 yalnızca ad desenidir; **katalogda gerçekten varsa** küçük tercih puanı alır (gerçek OpenRouter kataloğunda üçü de bulundu, R2) |
| 5 | Karar kaydı | `routing_decisions`: task/orchestration/agent ID, profil, kategori, kaynak, seçilen model, tüm karar (adaylar + puan parçaları + gerekçe + elenme nedenleri), tahmini maliyet/token, yedek olayları, durum, zaman. Gerçek token/maliyet **usage_records'tan ajan kimliğiyle** okunur (Usage Engine ile tek kaynak); performans 9.1 ajan kayıtlarından |
| 6 | Bütçe | Görev başına sınır (9.5), orchestrator görev bütçesinin kalanı (harcanan + bu planda ayrılan tahminler), oturum/proje/günlük/ajan bütçeleri → en sıkısı. Kaliteyi sağlayan en ekonomik aday; en pahalı model kendiliğinden seçilmez. Yetmezse: daha ekonomik model + kalite farkı ("Güçlü → Hafif") + bölme önerisi + onay; hiçbiri sığmıyorsa seçim yok. Fiyat yoksa "Tahmini maliyet bilinmiyor" |
| 7 | Fallback | Yalnızca otomatik seçimde; yerel→yerel, ücretsiz→ücretsiz, daha pahalı değil, maliyeti bilinmeyene geçmez, onay gerektirmez, zorunlu yetenek/bağlam zaten sağlanmış aday. Yoksa görev durur ve seçenekler (onayla bulut, daha pahalı vb.) sonuca yazılır. Sahte araç çağrısı yok (tool calling "no" olan aday baştan elenir), içerik sessizce kırpılmaz |
| 8 | Manuel tercihler | Ayarlar → Uzman model seçimi: Senior/Routine Coding, Research, Creative, Testing sabitleme; merkezi model Ayarlar → Merkezi Orchestrator. Sabitleme korunur; erişilemezse görev engellenir, plan onayında bildirilir (otomatik değiştirilmez) |
| 9 | Açıklanabilirlik | Görev kartında: kategori, rol profili, model + sağlayıcı, seçim kaynağı, motor, tahmini maliyet ve token, gerekli yetenekler, gerekçe, bütçe/kalite notları, seçenekler, yedek olayları, alternatifler ve maliyetleri (puan, elenme/onay nedeni). Merkezi model kararı ayrıca |
| 9 | Kullanıcı değiştirir, bağlam güvenle aktarılır | Plan onayı beklerken "Modeli değiştir" (Manual). Bulut modeli için açık onay (`CLOUD_CONFIRM_REQUIRED` → "Onayla ve buluta gönder"); gizlilik tercihi açıksa bulut reddedilir; bütçe/bağlam/zorunlu yetenek ihlali reddedilir. Görev talimatı ve bağımlı sonuçlar dağıtım anında seçilen modele aktarılır |
| 10 | Ajan Yönetim Merkezi | Listede seçim kaynağı (Automatic/Pinned/Manual); detayda "Model seçimi" kartı: kategori, kaynak, gerekçe, tahmini/gerçek token ve maliyet, yedek olayları |

Kurallar: Free Mode arayüzü, ComfyUI ve medya üretim sistemleri değiştirilmedi (yalnızca durumları okunuyor). Sağlayıcı katmanında iki küçük genişletme: OpenRouter `output_modalities`, Ollama yetenek listesinden giriş modaliteleri.

## 3. Ayarlar ve arayüz
- **Ayarlar → Uzman model seçimi** (yeni): akıllı yönlendirme aç/kapat (varsayılan açık; yalnızca orchestrator açıkken etkili), kalite (Ekonomik/Dengeli/En iyi), gecikme tercihi, rol sabitlemeleri, 11 ağırlık (+ varsayılana dön), Model Yetenek Kaydı tablosu (arama, "yalnızca kullanılabilir", kaynak üst simgeleri P/D/B/U/I, fiyat, bağlam, lisans, kullanılamama gerekçesi).
- **Sohbet / Ajanlar → plan kartı:** model hücresinde seçim kaynağı rozeti; satır açılınca karar ayrıntısı ve "Modeli değiştir".
- Kullanıcı yetenek düzeltmesi (`routing.overrides`) ayar dosyasında desteklenir; bunun için ayrı bir arayüz yok.

## 4. Testler — mock (14 senaryo)

`tests/model-router.test.ts` (birim: kayıt, analiz, seçim, bütçe, fallback) ve `tests/model-router-runtime.test.ts` (gerçek `AgentRuntime` + Orchestrator + izin motoru + SQLite; model yanıtları betiklenmiş).

| # | Senaryo | Sonuç |
|---|---|---|
| 1 | Basit kodlama → ekonomik model (en ucuz uygun aday, en pahalı değil) | PASS (mock) |
| 2 | Karmaşık kodlama → güçlü model (kaliteyi sağlayan en ekonomik; frontier gerekmedi) | PASS (mock) |
| 3 | Araştırma → tool calling uyumlu model (tool calling "no" elenir) | PASS (mock) |
| 4 | Görsel üretim → görsel motoru (Z-Image Turbo) + aracı çağıran model | PASS (mock) |
| 5 | Yeteneği olmayan aday maliyetten önce elenir; motor yoksa yalnızca öneri (görsel, müzik) | PASS (mock) |
| 6 | Sabitleme korunur; sabit model yoksa otomatik değiştirilmez, "otomatik uygula"da bile onay beklenir | PASS (mock, birim + çalışma zamanı) |
| 7 | Manuel seçim sabitlemeden önce gelir; çalışma zamanında manuel değişiklik uygulanır ve alt ajan o modelle çalışır | PASS (mock) |
| 8 | Bağlam kontrolü: sığmayan model elenir (kırpma yok); hiçbiri sığmazsa seçim yok | PASS (mock) |
| 9 | Maliyet karşılaştırması: aday başına tahmin; yerel $0, fiyatsız null | PASS (mock) |
| 10 | Bütçe sınırı: asla aşılmaz, kalite farkı + bölme önerisi + onay; yetmezse seçim yok; fiyatsız bulut elenir | PASS (mock) |
| 11 | Sağlayıcı hatası: kurallı yedeğe geçiş ve kayıt; yedek yoksa durur + seçenekler; sabit/ücretli→pahalı geçiş yok | PASS (mock) |
| 12 | Yerelden izinsiz buluta geçilmez (seçim, fallback, manuel değişiklik onayı, gizlilik tercihi) | PASS (mock) |
| 13 | Doğru muhasebe: karar ↔ ajan ↔ usage_records; kararların gerçek kullanımı = orchestration toplamı | PASS (mock) |
| 14 | Karar nedenleri raporlanır: kategori, model/sağlayıcı, gerekçe, maliyet, alternatifler, yetenekler | PASS (mock) |

Ek: kayıt kaynak etiketleri (OpenRouter, Ollama, özel sağlayıcı, Claude, medya, gerçek görev verisi, kullanıcı düzeltmesi), ağırlık ayarı, rol ailesi yalnızca katalogda varsa, yönlendirici kapalıyken 10.4 davranışı.

**E2E** (`tests/e2e/smoke.e2e.mts`, görünmeyen masaüstü, uygulama sesi kapalı): yeni adım "Uzman model seçimi (10.5)": kayıt tablosu (Ollama tool calling "Provider Verified", kurulu olmayan Z-Image "yok"), dinamik sabitleme listesi, plan kartında iki görevde model + kaynak, merkezi model kararı, karar ayrıntısı (kategori, gerekçe, tahmin, alternatifler), karmaşık kod görevinin en güçlü yerel kademeye gitmesi, manuel değişiklik (Manual), onay sonrası alt ajan isteklerinin seçilen modellerle yapılması, karar kayıtları (kaynaklar, ajan, durum, gerçek çağrı), Ajan Merkezi'nde seçim kaynağı ve "Model seçimi" kartı.

## 5. Testler — gerçek sağlayıcılar

`tests/live/phase97/router.live.test.ts` → `tests/live/phase97/results/router.json` (git dışı). Yerel: anahtarsız `npx vitest run -c vitest.live.config.mts tests/live/phase97/router.live.test.ts`; bulut: `npm run test:real -- router --max-usd 0.02` (anahtar gizli sorulur, hiçbir yere yazılmaz; sonuç dosyası yazılmadan önce denetlenir).

| # | Madde | Sonuç | Kanıt |
|---|---|---|---|
| R1 | Kayıt gerçek yerel sağlayıcıdan | **PASS (gerçek)** | Ollama `gemma4:12b`: tools/vision/reasoning/ses girişi = yes (Provider Verified, `/api/show`), bağlam 262 144, $0, kademe Standart (Inferred, ~11.9B) |
| R2 | Gerçek OpenRouter kataloğu üzerinde seçim (model çağrısı yok, $0) | **PASS (gerçek veri)** | 459 model, fiyatlar sağlayıcıdan. Basit → `liquid/lfm-3-1.7b:free` (Hafif, $0); karmaşık → `nvidia/nemotron-3-ultra-550b-a55b:free` (Güçlü, $0); görsel → LLM seçilmedi, 10 görsel çıktılı bulut modeli "öneri". Rol ailesi kataloğu: `anthropic/claude-fable-5.2`, `claude-opus-5.5`, `claude-sonnet-5.5` mevcut |
| R3 | Gerçek Ollama ile orchestrator: karar kaydı + ajan bağlantısı + muhasebe | **FAIL (ortam) / kısmi kanıt** | 20:44'ten sonraki üç çalıştırmada (resmi sonuç dosyası 20:54 UTC; ayrıca 20:56 UTC tek madde denemesi) merkezi planlama çağrısı 120 sn bağlantı süre sınırında zaman aşımına uğradı: Unreal Editor açık, GPU %99, VRAM 11.4/12.3 GB, model büyük ölçüde CPU'da. Kayıt bu durumda da tutarlıydı (karar `failed`, ajan bağlı, 1 çağrı, uydurma token yok) ama sıkı ölçüt (sağlayıcının bildirdiği token > 0) sağlanmadığı için FAIL. Kullanıcıyı etkilememek için daha fazla tekrarlanmadı. Daha önceki tam çalıştırmada (20:44 UTC, aynı kod, daha gevşek eski ölçütle kaydedildi) model işi 3 alt ajana böldü: T1 technical_research ve T2 code_review **completed** (2763+468 ve 2473+241 gerçek token), T3 failed; merkezi karar `failed` = orchestration durumu, 1111 giriş token; 3/3 görev kararı ajan kimliğiyle bağlı, karar ↔ usage_records uyuşmazlığı 0; tek yerel model olduğu için "Yalnızca 1 uygun aday" notu. Bu veriler yeni ölçütü de sağlıyor, ancak JSON üzerine yazıldığı için resmi sonuç olarak sayılmadı |
| R4 | Sabit model gerçek kayıtta yok → otomatik değiştirilmez | **NOT TESTED** | Gerçek model bu görevi doğrudan yaptı (alt ajan planı üretmedi); sabitlenen role düşen görev oluşmadı. Davranış mock'ta ve çalışma zamanı testinde PASS |
| R5 | Gerçek OpenRouter çağrısı: seçim bütçe içinde, karar + maliyet = usage_records | **NOT TESTED** | Ortamdaki `OPENROUTER_API_KEY` gerçek anahtar değil (9 karakter, `sk-or-` ile başlamıyor; ilk çalıştırmada bu değerle yapılan tek istek HTTP 401 aldı, maliyet $0, görev kontrollü `failed`). Çalıştırmak için kendi terminalinizde: `npm run test:real -- router --max-usd 0.02` |

**Gerçek sağlayıcı doğrulaması özeti:** 2 PASS (R1 gerçek yerel sağlayıcı, R2 gerçek OpenRouter kataloğu), R3 ortam nedeniyle FAIL (kısmi gerçek kanıt yukarıda), 2 NOT TESTED. Şartnamedeki "10.3'e geçmeden önce yönlendiricinin gerçek sağlayıcılarla çalıştığı ve kararların doğru kaydedildiği doğrulanır" koşulu **tam olarak karşılanmadı**: gerçek bulut çağrısı (R5) geçerli bir OpenRouter anahtarıyla, R3 ise GPU boşken yeniden çalıştırılmalı.

## 6. Sonuçlar
- `npm run typecheck`: temiz
- Birim: **357/357** (28 dosya; 327 + 30 yeni), görünmeyen masaüstünde
- E2E: **40/40** (39 + yeni 10.5 adımı), son derlemeyle, görünmeyen masaüstünde, uygulama sesi kapalı
- Gerçek sağlayıcı: 2 PASS / 1 FAIL (ortam) / 2 NOT TESTED
- Kurulum dosyası üretilmedi (istenmedi).

## 7. Bilinen sınırlar
- Yönlendirici yalnızca orchestrator açıkken (varsayılan kapalı) alt görevlerde çalışır; orchestrator kapalıyken 9.5 yönlendiricisi (Manuel/Öneri/Otomatik) aynen geçerlidir.
- Kalite kademesi fiyattan veya parametre boyutundan **çıkarımdır** (Inferred); ücretsiz ve boyutu bilinmeyen modellerde kademe "?" olur. Gerçek görev/benchmark verisi biriktikçe başarı ve "Benchmark Verified" güçlü yönler öne geçer; kullanıcı kademeyi düzeltebilir.
- Görev analizi anahtar sözcük kurallarıdır (LLM çağrısı yok); plan görevlerinde karmaşıklık genel analiz + öncelikten türetilir.
- Görev başına manuel değişiklik yalnızca plan onayı beklerken yapılabilir; çalışan görevin modeli değişmez.
- Yedek modele geçiş görev başına bir kez denenir; merkezi model (planlama/sentez) için otomatik yedek yoktur (sabit/manuel kabul edilir).
- Tahmini token/maliyet sezgiseldir; gerçek değer her zaman usage_records'tan gösterilir.
- Yerel modelde uzun planlama istemi, GPU başka işle doluyken 120 sn bağlantı süre sınırına takılabilir (10.4'ten bilinen; bu aşamada değiştirilmedi).

## 8. Commit'ler
| Commit | İçerik |
|---|---|
| `a8053fb` | 10.5a — Model Yetenek Kaydı (kaynak etiketli yetenekler, dinamik fiyat, yerel medya motorları) |
| `6c8d3fa` | 10.5b — görev analizi, seçim motoru, rol profilleri, bütçe ve fallback kuralları |
| `015986a` | 10.5c — karar kaydı (migration 12), bütçe, sabitleme, sağlayıcı yedeği, Orchestrator/IPC entegrasyonu |
| `72c9c37` | 10.5d — açıklanabilirlik arayüzü, Uzman model seçimi ayarları, Ajan Merkezi özeti |
| `00df493` | 10.5e — E2E adımı, gerçek sağlayıcı testi (`test:real -- router`), Ollama giriş modaliteleri |
| (bu commit) | Rapor, mimari ve yol haritası |
