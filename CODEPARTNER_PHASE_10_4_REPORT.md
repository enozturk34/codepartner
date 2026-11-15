# CodePartner — Aşama 10.4 Raporu: Merkezi AI Orchestrator

Tarih: 2026-11-15 · Dal: `main`

> **İsimlendirme notu:** Şartname bu işi "Phase 10.1 — Central AI Orchestrator" olarak adlandırıyor ve `CODEPARTNER_PHASE_10_1_REPORT.md` istiyor. 10.1–10.3 numaraları zaten kullanıldı (10.1 model yöneticisi ve Türkçe ses, 10.2 görsel üretimi, 10.3 anlatımlı video; raporları mevcut). Var olan raporların üzerine yazılmadı; bu iş **Aşama 10.4** olarak adlandırıldı.

İşaretler: **PASS (mock)** betiklenmiş model yanıtlarıyla gerçek çalışma zamanında · **PASS (gerçek)** Ollama `gemma4:12b` ile · **NOT TESTED** gerekçesiyle · **FAIL**.

## 1. Mimari (mevcut yapının üzerine; yeniden yazma yok)

```
kullanıcı görevi → AgentRuntime.execute
  ├─ orchestrator kapalı → eskisi gibi ana ajan döngüsü
  └─ orchestrator açık → orchestrate()
        merkezi model anlık görüntüsü (resolveCentral) · görev bütçesi (run.hardLimit)
        Orchestrator.run (src/main/agent/orchestrator/engine.ts)
          1. analiz: sezgisel sınıflandırıcı (model çağrısı yok) + yetenek kaydı
             └─ bağlam penceresine sığmıyorsa → kontrollü hata, model çağrılmaz
          2. basit iş → DOĞRUDAN: mevcut agentLoop / Claude köprüsü (plan ve alt ajan yok)
          3. aksi halde PLAN: merkezi model, araçsız tek çağrı → JSON → Zod + bağımlılık/döngü/sınır doğrulaması
             (geçersizse 1 düzeltme isteği; yine geçersizse doğrudan yürütme) · model "direct" derse doğrudan
          4. ONAY: "onay bekle" → kullanıcı onaylar/reddeder · "otomatik uygula"
          5. DAĞITIM: dispatcher (DAG) → runSubagentCore (mevcut alt ajan çekirdeği)
          6. SENTEZ + KALİTE KONTROLÜ: merkezi model, araçsız; olmazsa deterministik özet
```

Yeni dosyalar: `src/main/agent/orchestrator/{capabilities,classify,plan,dispatcher,engine}.ts`, `src/shared/orchestrator-types.ts`, `src/main/persistence/orchestration-repo.ts` (migration 11), `src/renderer/src/components/agents/OrchestrationPanel.tsx`, `src/renderer/src/components/settings/OrchestratorSection.tsx`, `src/renderer/src/stores/orchestrator.ts`, `tests/orchestrator.test.ts`, `tests/live/orchestrator.live.test.ts`.

## 2. Şartname maddeleri

| # | Madde | Uygulama |
|---|---|---|
| 1 | Merkezi model talebi anlar, plan üretir, dağıtır, birleştirir, kalite kontrolü yapar; basit işte ajan oluşturmaz | `engine.ts`; basit iş sezgisel olarak belirlenirse planlama çağrısı bile yapılmaz |
| 2 | Merkezi model ayarlardan, liste sağlayıcı katmanından dinamik | `centralModels()`: `catalog.status()` (Ollama, LM Studio, OpenRouter, özel) + Claude Code CLI. Model adı koda sabitlenmez (Claude'un modeli Claude Agent ayarından). Gösterilen: model ID, sağlayıcı, bağlam, tool calling, vision, streaming, maliyet (1M token fiyatı / yerel $0 / abonelik) ve uyarılar |
| 2 | Merkezi model değişince oturumlar bozulmaz | Görev başında anlık görüntü (`run.model`); oturumun kendi `provider/model` alanı değişmez; çalışan görev eski modelle biter; kullanılamayan model kontrollü hata verir |
| 3 | 17 kategori; Task Type, Complexity, Required Capabilities/Tools, Estimated Context/Cost, Privacy, Expected Output | `TaskAnalysis`; sezgisel + model analizi birleştirilir, **yetenek kullanılabilirliği her zaman kayıttan** gelir |
| 3 | Desteklenmeyen yetenekler kullanılabilir gösterilmez | Kayıt: TTS/görsel/anlatımlı video yalnızca ayar açık ve bileşen kuruluysa kullanılabilir; müzik, ses üretimi, motion design, video modeli her zaman "Yok". Bu yetenekleri isteyen plan görevi `unsupported` olur ve yürütülmez |
| 4 | Plan: Task ID, açıklama, Parent, Assigned Agent, Capability, Preferred Model, Dependencies, Expected Output, Completion Criteria, Priority, Estimated Cost | `PlanTask`; üst görevler gruplamadır (yürütülmez, durumu alt görevlerden); döngü/bilinmeyen bağımlılık/sınır reddi |
| 4 | Tercih edilen model güvenliği | Yalnızca listede olan, kullanılabilir, araç destekli ve **otomatik bulut geçişi gerektirmeyen** model kabul edilir; aksi halde merkezi model + gerekçe notu |
| 5 | Dispatcher; research/code/test/review + yaratıcı ajan; ajan yeniden kullanımı | Yeni rol `creative` (Yaratıcı içerik ajanı: okuma + `text_to_speech`, `generate_image`, `create_video`). Aynı `agentKey` → aynı alt oturum (bağlam korunur) |
| 5 | Tekrar yok, bağımlılıklar | Her ajana diğer görevlerin listesi ("bunları YAPMA") ve yalnızca kendi bağımlılıklarının raporları verilir; bağımlılığı tamamlanamayan görev `skipped` |
| 5 | Dosya kilitleri, çakışma | Değişmedi (runTool); ayrıca kod ajanları dispatcher'da birbirleriyle aynı anda çalışmaz |
| 5 | Derinlik, toplam ajan, eşzamanlılık limitleri; sonsuz alt ajan yok | `orchestrator.maxDepth` (1–3, varsayılan 1 = eski davranış), `maxAgents` (görev başına, eşzamanlı başlatmada yarışsız sayım), `maxConcurrent` (ana ajanın doğrudan alt ajanları; iç içe ajan ebeveyninin yerini kullanır → kilitlenme yok). **Sınırlar `spawn_subagent` için de geçerli** |
| 6 | Ajan Yönetim Merkezi | Ana ajan detayında plan kartı: görev dağılımı, ajan/rol, model, bağımlılık, durum, tahmini/gerçek maliyet, görev sonucu (genişletilebilir), çalışan alt ajanı **Durdur**. Sohbet üstünde etkin plan kartı + orchestrator alt ajanlarının onay bekleyen araç çağrıları |
| 6 | Durumlar yalnızca gerçek olaylardan; sahte yüzde yok | Durumlar dispatcher/ajan olaylarından; ilerleme yüzdesi yok (testte doğrulanır). Yeni olaylar: `OrchestrationStarted`, `PlanCreated`, `PlanApproved`, `PlanRejected`, `TaskResultReceived`, `ContextLimitReached`… |
| 7 | Usage Engine: merkezi/alt ajan tokenları, tahmini ve gerçek maliyet, toplam, görev bütçesi; çift sayım yok | Merkezi çağrılar ana ajan kaydına `purpose='orchestration'`; alt ajanlar kendi kayıtlarına. Görünüm: merkezi + alt ajanlar = toplam (her kayıt tek ajana ait). Görev bütçesi `run.hardLimit` ("Görev bütçesi"): aşılınca yeni model çağrısı ve ajan başlatılmaz |
| 8 | Güvenlik | Her araç çağrısı tek `runTool` (Zod + Permission Engine + kilit + günlük). Alt ajan oluşturmak izin vermez (otomatik plan onayında da Ask modu onay ister). Claude merkezi model: plan/sentez çağrısı `--tools ""`, **boş** `--strict-mcp-config`, `--setting-sources user`, kancalar kapalı, tek tur; doğrudan yürütme 9.7 MCP izin köprüsüyle (`claudeLoop`, ana rol). Bulut merkezi model ayrı veri paylaşımı onayı ister; "yalnızca yerel" tercihi bulut merkezi modeli engeller |
| 9 | Plan onayı iki mod; otomatikte de izin motoru; görev sırasında müdahale; gelecekteki çalışma modlarıyla uyum | `planApproval: 'ask' \| 'auto'` (varsayılan `ask`). Müdahale: plan reddi, alt ajanı durdurma, ana görevi iptal/duraklatma, görev sırasında yazılan mesaj sonraki ajanlara ve sentezde merkezi modele aktarılır. Uyum noktası: `runtime.planApprovalFor(sessionId)` |
| 10 | 12 senaryo testi, mock/gerçek ayrı | §4 ve §5 |

Varsayılan: **Orchestrator kapalı** (Ayarlar → Merkezi Orchestrator). Mevcut kullanıcıların akışı değişmez; açıldığında basit işler yine doğrudan yapılır.

### Davranış değişikliği (bilinçli)
10.1–10.3'te medya araçları hiçbir alt ajana açılmıyordu. Şartname yaratıcı ajan görevlerini istediği için yalnızca yeni **Yaratıcı içerik ajanı** rolü bu araçları görür; araştırma/kod/test/inceleme ajanları hâlâ göremez ve araçlar yine yalnızca ayar açık ve bileşen kuruluyken sunulur. `tests/local-ai.test.ts`'deki ilgili test buna göre güncellendi (beklenti zayıflatılmadı: dört rol için `false`, `creative` için `true`; çalışma zamanı kapısı `tests/orchestrator.test.ts`'de ayrıca doğrulanır).

## 3. Ayarlar ve arayüz
- **Ayarlar → Merkezi Orchestrator:** aç/kapat; merkezi model (dinamik liste, "Oturumun modeli" varsayılan); seçilen modelin yetenek kutusu; bulut onayı; plan onayı; derinlik/ajan/eşzamanlılık/görev sayısı sınırları; görev bütçesi; bu kurulumun yetenek listesi (kullanılabilir/yok + gerekçe).
- **Sohbet:** etkin plan kartı (analiz, görevler, onayla/reddet, durdur, maliyet) ve orchestrator alt ajanlarının onay kartları.
- **Ajan Yönetim Merkezi:** ana ajan detayında plan kartı; yeni olay etiketleri; kullanım tablosunda "orchestrator" amacı.
- Claude Agent ayarlarına `creative` rolü için arka uç seçimi eklendi.

## 4. Testler — mock (gerçek çalışma zamanı, betiklenmiş model)

`tests/orchestrator.test.ts` — gerçek `AgentRuntime`, `PermissionEngine`, SQLite, dosya sistemi; yalnızca model yanıtları betiklenmiş.

| # | Senaryo | Sonuç |
|---|---|---|
| 1 | Basit görevi merkezi model doğrudan tamamlar (plan çağrısı ve alt ajan yok); model "direct" derse de alt ajan yok | PASS (mock) |
| 2 | Karmaşık görev alt görevlere ayrılır (şartnamedeki animasyonlu ürün tanıtım sitesi, 9 adım) | PASS (mock) |
| 3 | Birden fazla ajan oluşturulur; aynı ajan anahtarı aynı alt oturumu yeniden kullanır | PASS (mock) |
| 4 | Bağımlılıklar: her görev bağımlılıkları bittikten sonra başlar; başarısız görevin bağımlısı atlanır, bağımsız görev sürer | PASS (mock) |
| 5 | Alt ajan sonuçları bağımlı ajana ve merkezi modele aktarılır | PASS (mock) |
| 6 | Sonuçlar tek nihai yanıtta birleştirilir; desteklenmeyen görev varsa durum dürüstçe "kısmi/başarısız" | PASS (mock) |
| 7 | Merkezi model değişir: çalışan görev eski modelle biter, yeni görev yeni modelle, oturum modeli değişmez; kullanılamayan model kontrollü hata | PASS (mock) |
| 8 | Token/maliyet: merkezi (orchestration) + alt ajan kayıtları ayrı, toplam = tüm kayıtlar, alt ağaç toplamı aynı; görev bütçesi aşılınca ajan ve sentez çağrısı yapılmaz | PASS (mock) |
| 9 | Alt ajan iptali yalnızca o görevi iptal eder, bağımlısı atlanır, diğerleri ve sentez sürer; ana iptal her şeyi iptal eder | PASS (mock) |
| 10 | Plan onayı: onay beklenir, onayla çalışır, retle hiçbir alt ajan başlamaz; görev sırasında kullanıcı notu ajanlara ve sentezde merkezi modele iletilir | PASS (mock) |
| 11 | İzin motoru: Ask modunda alt ajan yazması onay bekler (otomatik plan onayına rağmen), korunan işlem (`npm publish`) Bypass'ta da engellenir, rol araç kısıtı; derinlik ve ajan sınırları | PASS (mock) |
| 12 | Bağlam sınırı: görev sığmazsa model çağrılmadan kontrollü hata; sağlayıcının bağlam hatası (planlama ve sentezde) kontrollü yönetilir | PASS (mock) |

Ek: sınıflandırma (17 kategori, Türkçe ünsüz yumuşaması dahil), plan doğrulama, dispatcher eşzamanlılık/yazar/ajan anahtarı kuralları, geçersiz JSON düzeltme döngüsü, dinamik merkezi model listesi, yaratıcı ajanın medya kapısı, yarıda kalan kaydın açılışta iptal işaretlenmesi, Claude merkezi modelin sahte CLI ile bayrakları (`--tools ""`, boş strict MCP, `--setting-sources user`).

**E2E** (`tests/e2e/smoke.e2e.mts`, görünmeyen masaüstü, ses kapalı): yeni adım "Merkezi Orchestrator (10.4)": ayarlarda açma, yetenek listesi (müzik/ses/motion/video modeli "Yok"), dinamik model listesi ve yetenek kutusu, plan onay kartı (3 görev, biri desteklenmiyor), onaydan önce alt ajan isteği yok, onay sonrası bağımlı inceleme ajanı araştırma raporunu alır, sentez yanıtı, Ajan Yönetim Merkezi'nde plan kartı. Sahte sunucuya betik sırasını bozmayan `route` seçeneği eklendi.

## 5. Testler — gerçek model (Ollama `gemma4:12b`)

`tests/live/orchestrator.live.test.ts` → `tests/live/last-orchestrator.json`. Sentetik demo proje; maliyet $0 (yerel).

| # | Senaryo | Sonuç | Kanıt |
|---|---|---|---|
| 1 | Basit görev doğrudan | **PASS (gerçek)** | mod=direct, plan çağrısı yok, 0 alt ajan, doğru tek cümlelik özet |
| 2 | Alt görevlere ayırma | **PASS (gerçek)** | Model geçerli JSON plan üretti: T1 research, T2 review←T1, T3 code←T1+T2 (130 sn) |
| 3 | Birden fazla ajan | **PASS (gerçek)** | 3 alt ajan (research, review, code) tamamlandı |
| 4 | Bağımlılıklar | **PASS (gerçek)** | T2 bağımlılığı bittikten sonra başladı; T3 her iki bağımlılıktan sonra |
| 5 | Sonuçların merkezi modele aktarımı | **PASS (gerçek)** | 3/3 rapor sentez girdisinde |
| 6 | Birleştirme | **PASS (gerçek)** | Tek nihai yanıt (Özet/Yapılanlar/Kalite kontrolü biçiminde), durum completed |
| 7 | Merkezi model değişimi | **NOT TESTED** | Tek yerel model kurulu (yeni model indirmek yasak); ortamdaki `OPENROUTER_API_KEY` gerçek bir anahtar değil (`/api/v1/key` 401). İstek yeni modele yönlendirildi ama 401 ile başarısız olduğu için PASS sayılmadı |
| 8 | Token ve maliyet | **PASS (gerçek)** | 8 kayıt, token kaynağı sağlayıcı: merkezi 5 290 tk (2 orchestration çağrısı), alt ajanlar 15 228 tk, görünüm toplamı 20 518 = toplam; maliyet $0 (yerel) |
| 9 | Ajan iptali | **PASS (gerçek)** | T1 iptal → cancelled, bağımlı T2 skipped, görev sürdü ve bitti |
| 10 | Plan onayı | **PASS (gerçek)** | Onay bekledi (3 görev), reddedildi → rejected, 0 alt ajan |
| 11 | İzin motoru (alt ajan yazması) | **NOT TESTED** | 1. deneme: model işi alt ajana vermedi (doğrudan); ana ajanın 4 yazma denemesinin hepsi Ask modunda onay istedi, reddedildi, dosya oluşmadı. 2. deneme: planlama çağrısı 120 sn bağlantı süre sınırında zaman aşımına uğradı (GPU %99, Unreal Editor açık); kullanıcıyı etkilememek için tekrarlanmadı. Alt ajan yolu mock'ta PASS |
| 12 | Bağlam sınırı | **PASS (gerçek)** | Ollama'nın bildirdiği 262 144 token pencereyi aşan görev model çağrılmadan kontrollü hatayla bitti. Sağlayıcının kendi bağlam hatası yolu gerçek modelle denenemedi (Ollama aşımda hata yerine kırpar) |

**Özet:** 10 PASS (gerçek) · 0 FAIL · 2 NOT TESTED. Claude Code merkezi model gerçek olarak çalıştırılmadı (**NOT TESTED**): API anahtarı ortamda yok; abonelik yolu kullanıcının uygunluk beyanlarını (`CP_ATTEST_OWN`, `CP_ATTEST_COMMERCIAL`) gerektirir ve bu beyan kullanıcı adına verilmedi. Bayraklar sahte CLI ile doğrulandı.

## 6. Sonuçlar
Birim, E2E ve gerçek model çalıştırmaları, 0.3.0 kurulum commit'i beklenirken depo dosyalarının birebir kopyası üzerinde yapıldı (aynı içerik bu commit'lerle depoya aktarıldı); aktarımdan sonra depoda typecheck ve orchestrator/local-ai testleri (40/40) yeniden çalıştırıldı.

- `npm run typecheck`: temiz
- Birim: **327/327** (26 dosya; 306 + 21 yeni)
- E2E: **39/39** (görünmeyen masaüstünde; gerçek TTS/ComfyUI/FFmpeg adımları dahil)
- Gerçek model: 10 PASS / 0 FAIL / 2 NOT TESTED

## 7. Bilinen sınırlar
- Orchestrator varsayılan kapalı; açmak Ayarlar → Merkezi Orchestrator.
- Sezgisel sınıflandırıcı anahtar sözcük tabanlıdır; yanlış "basit" kararı olursa iş yine merkezi modelle doğrudan yapılır (alt ajan oluşmaz).
- OpenRouter'da ayar listesinde katalog yerine kullanılan/son modeller görünür (sağlayıcı durumundaki liste).
- Claude merkezi model için bağlam penceresi ve vision CLI tarafından bildirilmez; bağlam denetimi sağlayıcı hatasına göre yapılır.
- Yerel modelde uzun planlama istemi, GPU başka işle doluyken 120 sn bağlantı süre sınırına takılabilir (mevcut sağlayıcı ayarı; bu aşamada değiştirilmedi).
- Plan düzenleme (görev ekle/çıkar) yok; kullanıcı onaylar veya reddeder, görev sırasında ajan durdurabilir veya not yazabilir.

## 8. Commit'ler
| Commit | İçerik |
|---|---|
| `c8f20d0` | 10.4a — çekirdek (yetenek kaydı, sınıflandırıcı, plan, dispatcher, motor), çalışma zamanı entegrasyonu, sınırlar, migration 11, IPC, birim testleri |
| `242eb74` | 10.4b — arayüz (ayarlar, sohbet plan kartı, Ajan Yönetim Merkezi) |
| `1f013c8` | 10.4c — E2E adımı, sahte sunucu `route` seçeneği, gerçek model testi ve sonuçları |
| (bu commit) | Rapor ve yol haritası |

`package.json`, `package-lock.json` ve `tests/e2e/upgrade.e2e.mts` (0.3.0 kurulum işi, başka oturum) bu commit'lere dahil değildir.
