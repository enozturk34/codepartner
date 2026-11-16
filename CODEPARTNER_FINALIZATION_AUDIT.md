# CodePartner — 1.0.0 Son Kalite Denetimi (başlangıç denetimi)

Tarih: 2026-11-16 · Dal: `main` · Başlangıç commit'i: `005a0dd` (sürüm 0.5.0) · Bu dosya düzeltmelere başlamadan önce yazıldı; düzeltmelerden sonraki durum `CODEPARTNER_FINAL_AUDIT.md` dosyasındadır.

Sınıflar: **COMPLETE** (kod + test ile doğrulandı) · **PARTIAL** (çalışır, bir parçası eksik) · **BROKEN** (hatalı davranış) · **MOCK ONLY** (yalnızca sahte sağlayıcı/sunucuyla test edildi) · **NOT TESTED** · **BLOCKED** (kullanıcı tarafı engel; kod değiştirilmedi).

## 1. Yöntem
- Kaynak: `src/` (≈39 500 satır TypeScript), 13 rapor (`CODEPARTNER_PHASE_9…10_8`, `RELEASE_0_5_0`, `REAL_MODEL_VALIDATION`), git geçmişi (10.1 → 10.8c), `tests/` (37 birim/entegrasyon dosyası, E2E, `tests/live/*` gerçek testler ve son sonuç dosyaları).
- 10.4–10.8 rapora güvenilmeden kod üzerinden doğrulandı: çağrı noktaları (`grep`), güvenlik katmanının tek geçiş noktası, mod kuralları, kaynak yöneticisi kapıları, yaratıcı kayıt.
- `TODO/FIXME/HACK/stub` taraması: **0 sonuç** (geçici uygulama bulunmadı).
- Temel çizgi: `npm run typecheck` PASS · `npm run isolated -- npx vitest run` **477/477 PASS** (37 dosya).

## 2. Bulunan sorunlar (düzeltme öncesi)
| # | Alan | Sorun | Önem | Durum |
|---|---|---|---|---|
| A1 | Sağlayıcı akışı (`providers/openai-compatible.ts`) | "Bağlantı zaman aşımı" `AbortSignal.timeout(120 sn)` olarak `fetch`'e veriliyordu. `fetch` sinyali yanıt **gövdesini de** keser: 120 sn'den uzun süren **her** akış (uzun kod yazan yerel model, yavaş bulut model) "The operation was aborted due to timeout" ile yarıda kesiliyordu. Gerçek HTTP sunucusuyla yeniden üretildi (700 ms sınırda 10 parçalık akışın 3. parçasında kesildi). Ayrıca kopan (veri gelmeyen) akış için ayrı bir algılama yoktu. 10.5.1/10.7 R5'teki zaman aşımı mesajıyla aynı imza | **Yüksek** (kararlılık, uzun görevler) | **BROKEN** |
| A2 | Kapanış (`index.ts`, `creative/registry.ts`) | Creative Studio'dan başlatılan oluşturma ve derin sağlık kontrolü işleri ajana bağlı değil; `before-quit` yalnızca `agent.cancelAll()` çağırıyordu. Uygulama bu sırada kapanırsa oluşturucu süreç ağacı (Node + headless Chrome) artık süreç olarak kalabiliyordu (10.8 raporundaki kalıntı hazırlık klasörünün kök nedeni) | Orta | **BROKEN** |
| A3 | Bağımlılık güvenliği | `npm audit`: `dompurify` (monaco-editor içinde) kritik uyarı — yalnızca `IN_PLACE` kipinde. Monaco `RETURN_DOM_FRAGMENT` kullanıyor (kod incelendi), `IN_PLACE` kullanılmıyor; renderer CSP'si `script-src 'self'`, sandbox açık. Diğerleri yalnızca derleme aracı (`electron-builder` → `minimatch`) | Düşük (istismar yolu yok) | Güncelleme paket indirme gerektirir (onaysız indirme yasak) → kalan risk olarak raporlanır |
| A4 | Electron sigortaları (fuses) | `RunAsNode`, `EnableNodeCliInspectArguments` vb. kapatılmamış. Paketli E2E (Playwright `_electron`) bu bayraklara dayanıyor; imzasız pakette yerel saldırgan zaten exe'yi değiştirebilir | Düşük | Kalan risk (değiştirilmedi; test altyapısını bozar) |

## 3. Özellik sınıflandırması

### 3.1 Çekirdek
| Özellik | Sınıf | Kanıt |
|---|---|---|
| IPC güvenliği: gönderen doğrulaması (ana pencere + ana frame + uygulama adresi), beyaz liste preload, her kanal için zod şeması, `settings:update` dışı kanallarla değişen ayarlar | COMPLETE | `window.ts:isTrustedSender`, `ipc/router.ts`, `ipc/schemas.ts`; tüm `ipcMain` kayıtları router'dan geçiyor (grep: router dışında 0); E2E IPC ret adımları |
| Pencere sertleştirmesi: `contextIsolation`, `sandbox`, `nodeIntegration:false`, webview yok, dış gezinme engeli, izin istekleri reddedilir, üretim CSP | COMPLETE | `window.ts`, `electron.vite.config.ts` |
| TypeScript tipleri | COMPLETE | `npm run typecheck` (node + web + e2e) PASS |
| Dosya erişim sınırları: realpath, symlink/junction kaçışı, UNC/cihaz yolu, ADS, hassas dosyalar, sürücü kökü/sistem klasörü reddi | COMPLETE | `security/paths.ts`, `tests/paths.test.ts` |
| Görev/konuşma geçmişi, oturum dallandırma, hafıza | COMPLETE | SQLite (WAL, `busy_timeout`), 13 migration (her biri işlemde), bozuk DB kurtarma (`quick_check` → yedek + yeni DB); `persistence.test.ts`, yükseltme E2E |
| Proje/workspace yönetimi, "CodePartner ile aç" | COMPLETE | E2E (ikinci başlatma dahil) |
| Değişiklik takibi, geri alma, checkpoint | COMPLETE (mock) | `changes/`, `tools.test.ts` |
| Git araçları (`git_status`, `git_diff` …) | COMPLETE (mock) | `tools/git-tools.ts` |
| Terminal ve izinler (node-pty, izin motoru, korunan komutlar) | COMPLETE | `permissions.test.ts`, `pty-and-misc.test.ts`; E2E |
| Hata/log sistemi, loglarda sır maskeleme | COMPLETE | `logger.ts:redact` (`sk-or-v1-`, `sk-ant-`, `ghp_` …), sağlayıcı hata gövdesinde anahtar maskeleme (`safeBody`) |
| Ayar kalıcılığı ve yeniden açılışta durum | COMPLETE | E2E ikinci açılış, mod kalıcılığı |
| Kapanışta süreçlerin sonlanması | **BROKEN → bkz. A2** | Ajan, PTY, TTS, ComfyUI, MCP, FFmpeg, sabit modeller kapatılıyor; Creative Studio işleri kapatılmıyordu |
| Bildirimler (Windows toast) | PARTIAL | Mantık birim testinde; gerçek toast görünümü testlerde kapalı (kullanıcının ekranı) → NOT TESTED |

### 3.2 Orchestrator ve Model Router (10.4–10.6)
| Özellik | Sınıf | Kanıt / not |
|---|---|---|
| Orchestrator: analiz → plan → uzman seçimi → bağımlılıklı alt görevler → birleştirme → sunmadan önce kontrol, başarısız alt görev yönetimi | COMPLETE (mock 12/12); gerçek 10/12 (10.5.1: S10 kararsız FAIL, S7 NOT TESTED) | `agent/orchestrator/*`; sabit senaryo yok — plan modelden gelir (`plan.ts` şema doğrulaması), sınıflandırma kurallı (`classify.ts`) |
| Router: yetenek, bağlam, maliyet, gecikme, VRAM, erişilebilirlik | COMPLETE (mock 14/14); gerçek katalog PASS (R1, R2) | `routing/select.ts` + `registry.ts`: OpenRouter canlı fiyatları, Ollama `/api/show` yetenekleri, ölçülen VRAM |
| R4 sabit rol (gerçek) | NOT TESTED | Gerçek model sabit role düşen plan üretmedi |
| R5 gerçek OpenRouter çağrısı + maliyet eşleşmesi | **FAIL** (10.7) | Seçilen bulut model 90 sn yanıt vermedi; ayrıca A1 tüm akışları 120 sn'de kesiyordu |
| Manual: model sessizce değişmez | COMPLETE (mock) | `runtime.ts`: Manual'da yönlendirme kapalı, Claude arka ucu yok, alt ajanlar oturum modeliyle, yedeğe geçiş yok (`MANUAL_MODEL_ONLY`) |
| Intelligent: izlenebilir seçim | COMPLETE (mock + gerçek R3) | Karar kaydı (migration 12), gerekçe, alternatifler |
| Free: backend engeli | COMPLETE (mock 15/15, gerçek F1–F4) | `FreeModeGuard` tek geçiş noktası `modelStream` (ilk deneme, retry, fallback aynı yerden), medya/creative/Claude/araç kapıları; OpenRouter'a `max_price=0`; çağrı sonrası maliyet ≠ 0 → ihlal kaydı |
| Free F5 (gerçek ücretsiz OpenRouter sohbeti) | **BLOCKED** | Kullanıcının OpenRouter gizlilik ayarı ücretsiz modelleri engelliyor (HTTP 404 "guardrail restrictions and data policy") |

### 3.3 Sağlayıcılar
| Sağlayıcı | Kimlik | Liste | Gerçek istek | Akış | Token | Hata/kota | Zaman aşımı | İptal | Retry/yedek | Maliyet | Sınıf |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Ollama (`gemma4:12b`) | — | ✓ | ✓ gerçek | ✓ | ✓ | ✓ | **A1** | ✓ | ✓ (Intelligent) | $0 | COMPLETE (gerçek), A1 hariç |
| LM Studio | — | ✓ mock | Bu makinede çalışmıyor (`last-validation-lmstudio.json`: hizmet yok) | | | | | | | | MOCK ONLY / NOT TESTED |
| OpenRouter | DPAPI anahtarı `/api/v1/key` ✓ (bugün: HTTP 200, limit $10, kullanım $0) | ✓ gerçek (460+ model, canlı fiyat) | ✓ (9.7, 2026-11-15, 8/8) | ✓ | ✓ | 404 politika, 401/402/429 açıklamaları | **A1** | ✓ | ✓ | ✓ `usage.cost` | COMPLETE (gerçek 9.7), R5 FAIL |
| Anthropic API | DPAPI'de anahtar var | ✓ | ✓ (9.7, 5/5) | ✓ | ✓ | ✓ | ✓ (SDK) | ✓ | — | ✓ | COMPLETE (gerçek 9.7) |
| Claude Code — API anahtarı (`--bare`) | ✓ | — | ✓ (9.7, 13/13) | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | COMPLETE (gerçek 9.7) |
| Claude Code — abonelik | Uygunluk kontrolü + iki beyan | | | | | | | | | | **BLOCKED**: kullanıcı CLI'da Max ile girişli, ancak CodePartner'da abonelik modu, beyanlar ve dataAck kapalı. Kod ayrımı doğrulandı: abonelikte hiçbir kimlik bilgisi verilmez, `ANTHROPIC_*`/`CLAUDE_*` ortamı temizlenir; API modunda yalnızca `ANTHROPIC_API_KEY` + `--bare` |
| `OPENROUTER_API_KEY` ortam değişkeni | Yer tutucu (9 karakter, `sk-or-` değil) — test koşucusu bunu tanıyıp DPAPI deposuna geçiyor | | | | | | | | | | COMPLETE (koşucu davranışı) |

### 3.4 Donanım ve kaynak yöneticisi (10.7)
| Özellik | Sınıf | Kanıt |
|---|---|---|
| GPU/VRAM/CPU/RAM ölçümü (RTX 4070 Ti 12 GB) | COMPLETE (gerçek) | 10.7: nvidia-smi ile birebir; bugün GPU 1.75 GB boşta |
| Yükleme/boşaltma, bellek tahmini (KV dahil), kuyruk, eş zamanlılık sınırı | COMPLETE (gerçek 7/7 + 10.8 11/11) | `resources/manager.ts`, `scheduler.ts` |
| Aktif görevin modeli boşaltılmaz; kaynak yetmezse sıraya alınır | COMPLETE (gerçek) | 10.7 gerçek test |

### 3.5 Creative Studio ve medya (10.1–10.3, 10.8)
| Yetenek | Dosya/bağımlılık | Lisans (ticari) | Sınıf |
|---|---|---|---|
| mg-styles-15 (15 stil, kare/MP4) | `C:\Users\oztur\mg-styles-15`, puppeteer-core + Chrome, FFmpeg | MIT ✓ (`lib/audio` örnekleri CC0, SKILL.md'ye göre) | COMPLETE (gerçek 10.8) |
| Lemo-Opuscar (66 stil) | `C:\Users\oztur\lemo-opuscar`, playwright-core, FFmpeg | MIT ✓ | PARTIAL: görüntü COMPLETE; ses katmanı (Kokoro modeli kurulu değil, edge-tts çevrimiçi) entegre değil → video sessiz |
| Z-Image Turbo (ComfyUI) | `%APPDATA%\CodePartner\runtimes\comfyui` | Model Apache-2.0 ✓; ComfyUI GPL-3.0 (ayrı süreç, CodePartner ile dağıtılmaz) | COMPLETE (gerçek) |
| EMA Lightning TTS, Ahenk Cep TTS | `%APPDATA%\CodePartner\runtimes\tts` | 10.1 raporuna göre; 1.0.0'da yeniden doğrulanacak | COMPLETE (gerçek 10.1) |
| FFmpeg video hattı (16:9 / 9:16 / 1:1, altyazı SRT/libass) | `video/compose.ts` | FFmpeg sistem kurulumu (winget, LGPL/GPL derlemesi; CodePartner ile dağıtılmaz) | COMPLETE (gerçek 10.3) |
| Görsel düzenleme / stil dönüştürme | ComfyUI'de img2img/inpaint iş akışı ve modeli yok | — | Mevcut değil; arayüz boş kategori + gerekçe gösteriyor (varmış gibi gösterilmiyor) |
| Kompozisyon analizi (vision) | oturum modeli | — | COMPLETE (gerçek gemma4:12b) |
| kukumavnet-video | ücretli bulut TTS, dış `.env` | lisans yok (iç kullanım) | Bilinçli olarak entegre edilmedi |

### 3.6 Arayüz, kurulum, güncelleme
| Özellik | Sınıf | Kanıt |
|---|---|---|
| Sohbet, model/mod seçici, Ajan Merkezi, Creative Studio, Model Manager, kaynak paneli, kullanım/maliyet, ayarlar | COMPLETE | E2E 53/53 (kaynaktan), kurulu exe 52/52 (0.5.0) |
| E2E'de gerçek ComfyUI görsel/video adımları | NOT TESTED (10.6–10.8: GPU meşguldü) | Bugün GPU boş → 1.0.0'da çalıştırılacak |
| NSIS installer, kaldırıcı (sağ tık kaydı), yükseltme | COMPLETE (0.5.0) | 0.4.0 → 0.5.0 9/9 |
| Otomatik güncelleme | Yok (tasarım: yeni installer üzerine kurulum) | Yeni özellik eklenmeyecek |
| Kod imzası | Yok | SmartScreen uyarısı beklenir |

## 4. Düzeltme ve test planı
1. A1 ve A2'yi düzelt, gerçek süreç/HTTP sunucusuyla regresyon testleri yaz.
2. Tüm birim/entegrasyon testleri, E2E (GPU boş: gerçek ComfyUI adımlarıyla).
3. Gerçek testler (yerel, $0): orchestrator (gemma4:12b), Free Mode, kaynak yöneticisi, creative, ses, görsel, video.
4. Ücretli gerçek testler (OpenRouter R5, Anthropic, Claude Code API anahtarı) yalnızca onay ve bütçeyle.
5. 1.0.0 derlemesi, installer: temiz kurulum, kurulu exe E2E, 0.5.0 → 1.0.0 yükseltme, kaldırma + yeniden kurulum, paketin son kaynağı içerdiğinin doğrulanması.
