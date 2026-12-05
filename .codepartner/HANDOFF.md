# Devir Notu

Bir sonraki oturum/ajan için devir bilgisi.

<!-- codepartner:begin HANDOFF -->
<!-- Bu bölüm CodePartner tarafından yönetilir. Kendi notlarınızı bu bloğun dışına yazın; blok içi elle düzenlemeler korunur, çakışmada onay istenir. -->

## T2 → T3/T4 devri

Public API: `src/main/projectMemory/index.ts` (yalnızca buradan içe aktarın). Electron bağımlılığı yok, model çağrısı yok, senkron fs.

- Giriş: `createProjectMemory(root, { mode })` → `ProjectMemory`
- İstem bağlamı (T3): `mem.buildContext({ maxChars, scopeDir })` → `{ text, instructions, warnings }`; mevcut `prompt.ts` içindeki `projectInstructions` bununla değiştirilebilir. Claude Code / Orchestrator / alt ajan yollarına da aynı `text` verilmeli.
- Yazım (T3 araçları, görev bitişi): `mem.propose(changes, { reason, actor })` → status: applied | noop | queued | blocked | conflict
- Kuyruk ve geçmiş (T4 paneli): `listProposals`, `getProposal` (preview/mergeSuggestion: before/after diff), `approve(id, { force })`, `reject`, `history`, `getChange`, `undo(id, { force })`
- Dış değişiklik: `checkExternalChanges()`, `acceptExternal(path)`; analiz: `analyze()` → conflicts + stale
- Modlar: `MEMORY_MODES`, `DEFAULT_MEMORY_MODE` (smart_auto), `setMode`; kritik değişiklik tanımı UI için `CRITICAL_CHANGE_RULES` / `MEDIUM_CHANGE_RULES`
- Ayar şeması (T4): settings içine `projectMemory.mode` eklenmeli (zod enum = MEMORY_MODES); IPC kanalları + zod şemaları T4/T3 işidir.
- Yerel durum `.codepartner/.state/` altındadır ve `.codepartner/.gitignore` ile depodan hariç tutulur.

## T3 → T4/T5/T6 devri

Entegrasyon katmanı: `src/main/agent/project-memory/` (index.ts üzerinden içe aktarın). Model çağrısı ve ağ erişimi yok.

- `ProjectMemoryService` main/index.ts’de oluşturulur; AgentRuntime (`deps.projectMemory`) ve registerIpc (`ctx.projectMemory`) aynı örneği alır.
- Panel (T4) aynı ProjectMemory örneğini `projectMemory.memoryFor(root)` ile almalı (listProposals/approve/reject/history/undo/checkExternalChanges).
- Ayarlar hazır: `settings.projectMemory` = { enabled, mode, autoUpdate, scaffoldNewProjects, handoffRatio } (shared/types.ts ProjectMemorySettings, settings.ts projectMemorySettingsSchema, ipc/schemas.ts partialSettings). T4 yalnızca UI ekler; şemayı yeniden tanımlamamalı.
- Kancalar: projects:pickAndAdd → onProjectAdded (boş klasör iskelet / tarama), projects:open → onProjectOpened (tarama önbelleği). Arka planda (setImmediate), hatası açılışı engellemez.
- Bağlam: agentLoop (ana + alt ajan) ve claudeLoop (--append-system-prompt) `buildContext` kullanır; hafıza kapalıysa eski tek dosya okuması (artık veri etiketli) sürer.
- Görev bitişi: send().done içinde (oturum serbest kaldıktan sonra) completeTask; HANDOFF: agentLoop adım > 1 ve doluluk ≥ handoffRatio, görev başına bir kez.
- Testler: tests/project-memory-integration.test.ts (gerçek git + gerçek AgentRuntime + sahte Claude CLI).

- [doğrulanmış] T2 tamamlandı: çekirdek modül + 30 birim testi; mevcut testlerde regresyon yok
  _kaynak: T2 · tarih: 2026-12-04 · id: e-25b69b1ca1_
- [doğrulanmış] Çalışma ağacında T2 öncesinden kalan commit edilmemiş değişiklikler var (runtime.ts, register.ts, ipc.ts, stores/app.ts, SettingsView.tsx…); T2 bunlara dokunmadı
  _kaynak: T2 · tarih: 2026-12-04 · id: e-586d2dd2f1_
- [doğrulanmış] Kod tabanında henüz projectMemory kullanan yer yok; prompt.ts eski INSTRUCTION_FILES mantığıyla çalışmaya devam ediyor (T3 değiştirecek)
  _kaynak: T2 · tarih: 2026-12-04 · id: e-735d5cbdb2_
- [varsayım] Çelişki/olumsuzluk tespiti sezgiseldir (kural tabanlı); yanlış pozitif/negatif olabilir — T6 gözden geçirmeli
  _kaynak: T2 · tarih: 2026-12-04 · id: e-d3291a92d8_
- [doğrulanmış] T3 tamamlandı: context builder, proje oluşturma/açma kancaları, görev tamamlama hattı ve HANDOFF entegre; 23 entegrasyon testi + tüm paket geçiyor
  _kaynak: T3 · tarih: 2026-12-05 · id: e-dbc69d39c2_
- [doğrulanmış] T3 UI dosyalarına dokunmadı; değişen mevcut dosyalar: runtime.ts, prompt.ts, settings.ts, ipc/register.ts, ipc/schemas.ts, main/index.ts, shared/types.ts
  _kaynak: T3 · tarih: 2026-12-05 · id: e-7fd4fbacee_
- [doğrulanmış] T7 → sonraki ajan: T5’in 7 hatası düzeltildi (secrets.ts, store.ts, service.ts, context-builder.ts, runtime.ts); regresyon testleri tests/project-memory-integration.test.ts “T7 düzeltmeleri” ve tests/project-memory.test.ts. Açık: T6 raporu ulaşmadı → T6 bulguları ayrıca ele alınmalı; KNOWN_ISSUES “panel yok” kaydını geçersiz kılma önerisi onay kuyruğunda
  _kaynak: T7 · tarih: 2026-12-05 · id: e-df5520c631_
- [doğrulanmış] T8 → sonraki ajan: güvenlik incelemesi yeniden yapıldı (T6 raporu kayıptı) ve kritik/yüksek/orta bulgular düzeltildi; regresyonlar tests/project-memory-security.test.ts. Açık: düşük önemli D4 (ham düzenleme günlüğü maskesiz) ve D5 (karışık satır sonu) ele alınmadı; T6/T7 kayıtlarını geçersiz kılma önerileri onay kuyruğunda
  _kaynak: T8 · tarih: 2026-12-05 · id: e-ba7db1326a_
<!-- codepartner:end HANDOFF -->
