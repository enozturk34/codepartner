# CodePartner — Sürüm 1.0.2 Raporu

Tarih: 2026-11-16 · Dal: `main` · Önceki sürüm: 1.0.1 (`v1.0.1`, yerel etiket)

İşaretler: **PASS (gerçek)** gerçek ortamla · **PASS (mock)** sahte sunucu/betiklenmiş modelle · **NOT TESTED**.

## 1. Kapsam
| Değişiklik | Commit |
|---|---|
| Düzeltme: açık sohbet yokken Claude Code modeli seçilince "defaultModel.providerId" hatası | `053e955` |
| Çalışma modu ve izin modu yazma kutusunda; Shift+Tab Onay iste ↔ Otomatik | `2d4c9c6` |
| Sohbete dosya ekleme (resim, PDF, Word, metin) ve sesli mesaj (yerel Whisper) | `2ce30e5` |

Yeni bağımlılıklar (kullanıcı onayıyla): `pdfjs-dist` 6.5.438 (Apache-2.0), `mammoth` 1.13.0 (BSD-2-Clause). İkisi de yerelde çalışır, ağ bağlantısı kurmaz.

## 2. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon | PASS: 40 dosya, **512/512** (gerçek pdfjs-dist ve mammoth ile PDF/Word metin çıkarma dahil) |
| E2E, kaynaktan | PASS: **57/57** |
| E2E, paketlenmiş 1.0.2 (`release/win-unpacked/CodePartner.exe`) | PASS: **57/57**. Ekler adımı (PDF paket içindeki pdfjs-dist ile okunur) ve sesli mesaj adımı paketlenmiş uygulamada çalıştı. Görsel/video adımları bu çalıştırmada ortam kapatılarak atlandı |
| Sesli mesaj, gerçek (`tests/live/speech-to-text.live.test.ts`) | PASS (gerçek): CodePartner'ın Türkçe sesiyle (EMA) üretilen iki cümle yerel faster-whisper "small" ile yazıya çevrildi; WAV ve WebM/Opus (tarayıcı kayıt biçimi) için kelime eşleşmesi %100; 4 sn ses ≈ 2,7–2,9 sn'de |
| Sesli mesaj, uygulama içinde | PASS: E2E'de Chromium sahte mikrofonu kayıtlı Türkçe cümleyi çaldı; izin → MediaRecorder → FFmpeg → Whisper → yazma kutusu zinciri "Proje klasöründeki raporu özetle." metnini üretti. Kullanıcının gerçek mikrofonuyla **NOT TESTED** |
| Görsel model ile gerçek resim analizi | **NOT TESTED** (E2E'de modele giden isteğin `image_url` içerdiği sahte sunucuyla doğrulandı) |

**Gerçek testte bulunan ve düzeltilen hata:** Bilgisayardaki faster-whisper ortamının ses çözücüsü (PyAV) faster-whisper sürümüyle uyumsuz (`open() got an unexpected keyword argument 'metadata_errors'`). Çözüm: kayıt CodePartner'ın FFmpeg'i ile 16 kHz mono WAV'a çevrilir, Python yalnızca `wave` + numpy ile okur; PyAV kullanılmaz.

## 3. Kurulum dosyası
| Özellik | Değer |
|---|---|
| Dosya | `release/CodePartner-Setup-1.0.2.exe` (git dışı) |
| Boyut | 145 452 376 bayt (PDF okuyucu ≈ 17 MB ekledi) |
| SHA-256 | `3373E3C37F7065A9E148DB40036EBBEEB3E073F0DEA05FBC0EEBE02CB9E942C4` |
| Kod imzası | **Yok** (`NotSigned`); SmartScreen uyarısı beklenir |

**Paket doğrulaması (6/6 PASS, kurmadan):** win-unpacked ile kurulum dosyası aynı derlemeden (18:57:20 → 18:57:41); sürüm 1.0.2; `out/` 102/102 dosya yerel derlemeyle birebir; 1.0.2 kodu ana süreç paketinde; pdfjs-dist (pdf.mjs, pdf.worker.mjs) ve mammoth pakette; node-pty yerel modülleri asar dışında. Kurulum dosyasının kendisi açılarak denetlenemedi (7-Zip yok).

**Kurulum yaşam döngüsü testleri NOT TESTED:** Kullanıcı 1.0.1'i `C:\Program Files\CodePartner` altına kurmuş ve uygulama açık. Temiz kurulum / kaldırma / yükseltme testleri bu kurulumu değiştireceği için çalıştırılmadı. Kurulum betiği ve veritabanı şeması 1.0.0'dan beri değişmedi (1.0.0'da yaşam döngüsü testleri PASS).

## 4. Kullanıcıya kalan
- CodePartner'ı kapatıp `CodePartner-Setup-1.0.2.exe`'yi 1.0.1'in üzerine kurun (veriler korunur).
- İlk sesli mesajda Windows mikrofon izni isteyebilir.
- Gezgin "CodePartner ile aç" menüsü hâlâ geliştirme sürümünü gösteriyor: Ayarlar → Genel'de anahtarı kapatıp açın.
