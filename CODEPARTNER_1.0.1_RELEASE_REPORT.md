# CodePartner — Sürüm 1.0.1 Raporu

Tarih: 2026-11-16 · Dal: `main` · Önceki sürüm: 1.0.0 (`v1.0.0`, yerel etiket)

İşaretler: **PASS (gerçek)** gerçek ortamla · **PASS (mock)** sahte sunucu/betiklenmiş modelle · **NOT TESTED**.

## 1. Kapsam
1.0.0'dan sonra kullanıcı isteğiyle yapılan iyileştirmeler (ayrıntı: `CODEPARTNER_RELEASE_NOTES.md`):

| Değişiklik | Commit |
|---|---|
| Projeyi listeden kaldırma; silinmiş klasörler "bulunamadı" | `30d5548` |
| Claude kimlik doğrulaması: anında kaydedilen beyanlar, abonelik adımları, model seçicide Abonelik ↔ API | `918bf60` |
| OpenRouter kataloğunda Türkçe model açıklamaları (yerel modelle çeviri) | `e3df308` |
| Kenar çubuğunda "Kullanım" (Claude Code aboneliği, Claude API, OpenRouter) | `9c6e3f1` |
| Bulut modellerine yanıt başına çıktı üst sınırı (`max_tokens`) | `b25c79a` |

## 2. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 39 dosya, **498/498** (17 yeni test) |
| E2E, kaynaktan | PASS: **54/54** |
| E2E, paketlenmiş 1.0.1 (`release/win-unpacked/CodePartner.exe`) | PASS: **54/54**. Görsel/video adımları bu çalıştırmada ortam kapatılarak atlandı (gerçek ComfyUI/FFmpeg kaynaktan E2E'de ve 1.0.0'da doğrulandı) |
| Türkçe açıklama çevirisi, gerçek `gemma4:12b` (`tests/live/catalog-translate.live.test.ts`) | PASS (gerçek): 2 gerçek açıklama Türkçeye çevrildi, adlar korundu, ikinci istek önbellekten |
| Claude abonelik geçişi | E2E bu bilgisayardaki gerçek Claude Code CLI'ın uygunluk sonucuna göre dallanır (uygunsa Abonelik → API geçişi denenir, değilse seçeneğin kapalı olduğu doğrulanır); çalıştırmada hangi dalın çalıştığı kaydedilmedi. **Düzeltme:** CLI durumu Claude Code oturumu içinden okunduğunda ortam değişkenleri nedeniyle "claude.ai" görünüyordu; CodePartner'ın kullandığı temiz ortamda CLI API anahtarıyla (Console) girişli. Abonelikle gerçek görev **NOT TESTED** |
| Çıktı sınırı | PASS (mock): istek gövdesinde `max_tokens` gerçek HTTP ile doğrulandı; gerçek ücretli modelle **NOT TESTED** |

## 3. Kurulum dosyası
| Özellik | Değer |
|---|---|
| Dosya | `release/CodePartner-Setup-1.0.1.exe` (git dışı) |
| Boyut | 128 262 337 bayt |
| SHA-256 | `3F2B432509333E7BA26142B2C6E23BE9E754EB23D1B1852661CF26CE72CE1EC4` |
| Kod imzası | **Yok** (`NotSigned`); SmartScreen uyarısı beklenir |

**Paket doğrulaması (kurulum yapılmadan):** Kurulum dosyasıyla aynı `npm run dist` çalıştırmasında üretilen `win-unpacked` (17:55:22 → kurulum dosyası 17:55:42) denetlendi:
- `app.asar` içindeki sürüm 1.0.1
- `out/` altındaki **102/102** dosya yerel derlemeyle birebir (SHA-256)
- 1.0.1 değişikliklerinin kodu ana süreç paketinde (çıktı sınırı, çeviri, beyan kaydı, eksik klasör denetimi)
- node-pty yerel modülleri asar dışında (3 `.node`)

Kurulum dosyasının kendisi açılarak denetlenemedi (bu bilgisayarda 7-Zip yok); içeriğin `win-unpacked` ile aynı olduğu, aynı derleme çalıştırmasından üretilmesine dayanır.

**Kurulum yaşam döngüsü testleri NOT TESTED:** Bu bilgisayarda kullanıcının kurduğu **CodePartner 1.0.0** var. Temiz kurulum / kaldırma / 1.0.0 → 1.0.1 yükseltme testleri aynı kaldırma kaydını (uygulama kimliği) kullandığı için kullanıcının kurulumunu değiştirirdi; bu yüzden çalıştırılmadı. 1.0.0'daki yaşam döngüsü testleri (temiz kurulum, kurulu exe E2E, yükseltme, kaldırma, yeniden kurulum) PASS idi ve 1.0.1'de kurulum betiği (`build/installer.nsh`, `electron-builder.yml`) ile veritabanı şeması değişmedi.

## 4. Kullanıcıya kalan
- Kurulu 1.0.0'ın üzerine `CodePartner-Setup-1.0.1.exe` kurulabilir (veriler korunur).
- Kurulumdan sonra Ayarlar → Genel'de "CodePartner ile aç" anahtarını kapatıp açın: Gezgin menüsü şu an geliştirme sürümünü gösteriyor.
- Claude aboneliği: Ayarlar → Claude Agent → "Yeniden denetle" → "Abonelik modunu etkinleştir".
