# CodePartner — Mimari

## 1. Teknoloji seçimleri (2026-11 itibarıyla kararlı sürümler)
| Alan | Seçim | Not |
|------|-------|-----|
| Kabuk | Electron 45 | Node 24 tabanlı main process |
| Derleme | electron-vite 6 + Vite 8 | main / preload / renderer tek yapılandırma |
| UI | React 19, Tailwind CSS 4, shadcn/ui tarzı bileşenler (Radix), Lucide | Bileşenler `src/renderer/src/components/ui` altında kopya-sahiplik modeliyle |
| State | Zustand 5 | Renderer içi |
| Doğrulama | Zod 4 | IPC, ayarlar, araç parametreleri |
| Terminal | node-pty 1.1 (N-API prebuild) + @xterm/xterm 6 | Native rebuild gerektirmez |
| Veritabanı | `node:sqlite` (Node 24 yerleşik) | Native bağımlılık yok, WAL modu |
| Editör | Monaco (Aşama 3) | Diff görünümü |
| Tarayıcı | Playwright (Aşama 6) | Ayrı profil |
| Test | Vitest 5 | Birim + entegrasyon |
| Paketleme | electron-builder 26 (NSIS) | Aşama 8 ✅ |

> `node:sqlite` seçimi: better-sqlite3 her Electron sürümü için native rebuild gerektirir. Node 24'ün yerleşik SQLite modülü senkron API sunar ve Electron main process'te ek derleme gerektirmez. Repository katmanı soyutlandığı için ileride değiştirilebilir.

## 2. Katmanlar
```
┌──────────────────────────── Renderer (React, sandbox) ────────────────────────────┐
│  Sidebar · Header · Chat · Composer · RightPanel · TerminalPanel · Settings      │
│  Zustand stores ── window.codepartner (yalnızca preload'un açtığı tipli API)     │
└───────────────────────────────▲───────────────────────────────────────────────────┘
                                │ ipcRenderer.invoke / on (kanal beyaz listesi)
┌───────────────────────────────┴── Preload (contextBridge) ────────────────────────┐
└───────────────────────────────▲───────────────────────────────────────────────────┘
                                │ IPC Router: gönderen doğrulama + Zod şeması
┌───────────────────────────────┴──────── Main Process ─────────────────────────────┐
│ IPC Handlers                                                                      │
│   ├─ Agent Runtime (döngü, plan, iptal, context yönetimi)          [Aşama 3]      │
│   │     ├─ LLM Provider Layer (Ollama, LM Studio, OpenRouter, Custom) [Aşama 2/5] │
│   │     └─ Tool Execution Engine ── Permission Engine ── Tool Registry [Aşama 3/4]│
│   │            ├─ File tools · Terminal tools · Git tools                         │
│   │            ├─ Computer Use Engine (Playwright, UI Automation)  [Aşama 6]      │
│   │            └─ MCP client                                     [Aşama 7 ✅]      │
│   ├─ Project Context Engine (ignore kuralları, retrieval, hafıza) [Aşama 3/7]     │
│   ├─ Terminal Manager (node-pty)                                    [Aşama 1]     │
│   ├─ Secrets (safeStorage)                                          [Aşama 1]     │
│   └─ Persistence Layer (node:sqlite, migration, repository)         [Aşama 1]     │
└───────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Klasör yapısı
```
codepartner/
├─ docs/                       Phase 0 dokümanları
├─ electron.vite.config.ts
├─ electron-builder.yml
├─ src/
│  ├─ shared/                  main + preload + renderer ortak tipler ve IPC sözleşmesi
│  │  ├─ ipc-contract.ts       kanal adı → { input şeması, output tipi }
│  │  └─ types.ts
│  ├─ main/
│  │  ├─ index.ts              uygulama başlatma
│  │  ├─ window.ts             BrowserWindow + güvenlik ayarları + CSP
│  │  ├─ ipc/                  router.ts (doğrulama), handlers/*
│  │  ├─ persistence/          db.ts, migrations.ts, repositories/*
│  │  ├─ security/             paths.ts (realpath/traversal), secrets.ts
│  │  ├─ terminal/             pty-manager.ts, shells.ts
│  │  ├─ providers/            [Aşama 2]
│  │  ├─ agent/                [Aşama 3]
│  │  ├─ tools/                [Aşama 3]
│  │  └─ permissions/          [Aşama 4]
│  ├─ preload/index.ts         contextBridge API
│  └─ renderer/
│     ├─ index.html
│     └─ src/  main.tsx, App.tsx, components/, stores/, lib/
└─ tests/                      vitest
```

## 4. IPC tasarımı
- Tüm kanallar `src/shared/ipc-contract.ts` içinde tanımlıdır. Preload yalnızca bu listedeki kanalları açar.
- Main tarafında `registerHandler(channel, handler)`:
  1. `event.senderFrame` URL'si uygulamanın kendi origin'i mi (dev: Vite URL, prod: `file://` uygulama dizini)?
  2. Gönderen `webContents` ana pencereye mi ait?
  3. Girdi Zod şemasıyla `parse` edilir; hata → yapılandırılmış hata döner.
  4. Handler hatası yutulmaz: loglanır (sırlar maskeli) ve `{ ok:false, error }` döner.
- Olay akışları (terminal verisi, streaming token) main → renderer yönünde `webContents.send` ile, renderer'da preload'un tipli `on*` abonelik fonksiyonlarıyla alınır.

## 5. Agent Runtime akışı (Aşama 3)
```
kullanıcı mesajı → context hazırla (proje talimatı, ilgili dosyalar, özet)
  → LLM (stream) → metin | tool_call[]
  → her tool_call: Zod parse → PermissionEngine.check → (gerekirse UI onayı) → execute
  → sonuç (kırpılmış, sırlar maskeli) → LLM'e geri → ... (maxSteps / timeout / iptal)
  → nihai rapor + değişen dosyalar listesi
```
Araç çağrısı üretimi ile çalıştırılması ayrıdır; çalıştırma kararı her zaman Permission Engine'dedir.

### 5.1 Orchestrator ve uzman model seçimi (Aşama 10.4–10.5)
```
orchestrator açık → analiz → plan (merkezi model) → [10.5] her plan görevi için:
  routing/analyze (kategori, zorunlu yetenek, min kademe, bağlam) → routing/select:
    zorunlu yetenek/kullanılabilirlik/bağlam/gizlilik filtresi → bütçe filtresi → ağırlıklı puan
    → manuel > sabit > otomatik (otomatik yalnızca yerel veya merkezi modelin bulut sağlayıcısı)
  → karar kaydı (routing_decisions) → plan onayı (yönlendirici onay isterse "otomatik"te de) → dağıtım
  → sağlayıcı hatası: routing/fallback (aynı sınıf, daha pahalı değil) veya dur + seçenekler
```
Model Yetenek Kaydı: `src/main/agent/routing/registry.ts` (sağlayıcı kataloğu + Claude Agent + kurulu yerel medya motorları, kaynak etiketli).

## 6. Hata yönetimi
- Main: tek merkezî logger; API anahtarları ve `Authorization` başlıkları maskeleme filtresinden geçer.
- Renderer: ErrorBoundary + bildirim (toast).
- DB: her yazma transaction içinde; açılışta `PRAGMA integrity_check`, başarısızsa dosya yedeklenip yeniden oluşturulur ve kullanıcı bilgilendirilir.

<!-- codepartner:begin ARCHITECTURE -->
<!-- Bu bölüm CodePartner tarafından yönetilir. Kendi notlarınızı bu bloğun dışına yazın; blok içi elle düzenlemeler korunur, çakışmada onay istenir. -->

- [doğrulanmış] Çekirdek: src/main/projectMemory/ (store, document, discovery, secrets, sanitize, conflicts, policy, fsutil); Electron bağımlılığı ve model çağrısı yok, senkron fs; public API yalnızca index.ts
  _kaynak: T7 · tarih: 2026-12-05 · id: e-22dea20143_
- [doğrulanmış] Entegrasyon: src/main/agent/project-memory/ (service, context-builder, completion, scan, text); ProjectMemoryService main/index.ts’de tek örnek olarak oluşturulur, AgentRuntime ve IPC aynı örneği paylaşır
  _kaynak: T7 · tarih: 2026-12-05 · id: e-b5aa7fd04b_
- [doğrulanmış] Arayüz: src/renderer/src/components/memory/, settings/ProjectMemorySection.tsx, stores/project-memory.ts; IPC: src/main/ipc/project-memory-ipc.ts ve project-memory-panel.ts; ortak tipler src/shared/project-memory-types.ts ve project-memory-view.ts
  _kaynak: T7 · tarih: 2026-12-05 · id: e-eb6df32a28_
- [doğrulanmış] Disk: .codepartner/*.md depoya girer (yönetilen blok + deterministik kayıt kimlikleri); .codepartner/.state/ (state.json, proposals.json, history/) .codepartner/.gitignore ile hariç tutulur; açılış taraması önbelleği uygulama veri klasöründedir (userData/project-memory/scan-<hash>.json)
  _kaynak: T7 · tarih: 2026-12-05 · id: e-4437b8c90b_
- [doğrulanmış] Gizli veri maskelemesi noktaları: belgeye yazım (prepareText), öneri kuyruğu ve geçmiş meta verisi (store.ts redactChanges/redactMeta), isteme giden bağlam (context-builder cleanMemoryText, buildContext), açılış taraması (scan.ts)
  _kaynak: T7 · tarih: 2026-12-05 · id: e-b6de1761c0_
<!-- codepartner:end ARCHITECTURE -->
