# CodePartner

Windows 11 için masaüstü AI kodlama ajanı. Yerel (Ollama, LM Studio) ve — ileride — bulut (OpenRouter) modellerle çalışır. Arayüz Türkçedir.

> **Durum:** Aşama 0, 1, 3, 4, 5, 6 ve 7 tamamlandı; Aşama 2'nin çekirdeği çalışıyor. Yerel modellerin yanında OpenRouter ve özel OpenAI uyumlu sağlayıcılar kullanılabilir. İsteğe bağlı bilgisayar kontrolüyle ajan tarayıcıyı (Playwright) ve Windows uygulamalarını (UI Automation) kullanabilir. Büyük görevleri alt ajanlara bölebilir, proje hafızası tutar, uzun konuşmaları özetler ve MCP sunucularının araçlarını kullanabilir. Ajan proje dosyalarını okuyabilir, oluşturup düzenleyebilir, terminal ve Git komutları çalıştırabilir. Hangi işlemlerin onay isteyeceğini **Onay iste / Otomatik / İzinleri atla** modları belirler; korunan işlemler hiçbir modda yapılamaz. Her değişiklik geri alınabilir. Ajan döngüsü sahte model sunucusuyla doğrulandı; gerçek Gemma 4 ile henüz denenmedi. Ayrıntı: [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md)

## Gereksinimler
- Windows 11 x64
- Node.js ≥ 22.12 (geliştirme Node 24 ile yapıldı)
- Sohbet için: [Ollama](https://ollama.com) veya [LM Studio](https://lmstudio.ai) ve en az bir yüklü model (hedef: Gemma 4 12B, örn. `ollama pull gemma4:12b`)

## Kurulum ve çalıştırma
```bash
npm install
npm run dev          # geliştirme (HMR)
npm run build        # üretim derlemesi → out/
npm start            # derlenmiş uygulamayı aç
```
npm 11, yükleme betiklerini yalnızca `package.json → allowScripts` içindeki paketler için çalıştırır (node-pty, electron-winstaller). Electron ikilisi ilk çalıştırmada indirilir.

## Testler
```bash
npm run typecheck    # main/preload, renderer ve e2e için TypeScript
npm test             # Vitest: güvenlik, kalıcılık, sağlayıcılar, araçlar, izinler, geri alma, checkpoint, ajan döngüsü, terminal, UI Automation, Playwright, alt ajanlar, hafıza, sıkıştırma ve MCP (166 test)
npm run build && npm run test:e2e   # gerçek Electron penceresiyle uçtan uca smoke testi
```
E2E testi ayrı bir geçici veri klasörü (`CODEPARTNER_USER_DATA`) ve sahte OpenAI uyumlu sunucu kullanır; gerçek verinize dokunmaz. Ekran görüntüleri `tests/e2e/screenshots/` altına yazılır.

## Şu an çalışanlar
| Özellik | Durum |
|---|---|
| Proje klasörü açma, sabitleme, son projeler, kaldırma | ✅ |
| Oturumlar: oluştur, yeniden adlandır, sil; yeniden başlatmada korunur | ✅ |
| Ollama / LM Studio otomatik algılama, bağlantı testi, model listesi ve yetenekleri (API'den) | ✅ |
| Streaming sohbet, düşünce (reasoning) akışı, durdurma, token kullanımı | ✅ (sahte sunucuyla test edildi) |
| Oturum içinde model değiştirme, varsayılan model | ✅ |
| Gerçek terminal paneli (PowerShell / PowerShell 7 / CMD / WSL), çoklu sekme, süreç sonlandırma | ✅ |
| Ayarlar: Genel, Görünüm, LLM sağlayıcıları, Yerel modeller, Terminal, Kısayollar | ✅ |
| Agent Runtime: çok adımlı görev, plan, iptal, duraklat/sürdür, adım sınırı, görev sırasında yönlendirme | ✅ |
| 28 araç: dosya (13), terminal (6), Git (8), plan; native tool calling + metin protokolü | ✅ |
| Satır içi onay kartları; korunan işlemler (sistem dosyası silme, disk biçimlendirme, güvenlik ayarları…) her zaman engelli | ✅ |
| Değişiklik günlüğü, diff, sağ panel (plan / değişiklikler / araçlar), Monaco editör + diff editörü | ✅ |
| Ayarlar: Agent ayarları (araçlar, adım sınırı, zaman aşımları, protokol) | ✅ |
| OpenRouter: dinamik katalog, arama/filtre (ücretsiz, araç, görsel), fiyat, bağlam, `openrouter/free`, maliyet | ✅ |
| Özel OpenAI uyumlu sağlayıcılar (şifreli anahtar, model yetenek beyanı, akışsız destek) | ✅ |
| Buluta geçişte gizlilik onayı, oturum içinde model değişimi | ✅ |
| Bilgisayar kontrolü: Playwright (Edge/Chrome, ayrı profil) + Windows UI Automation, ekran görüntüsü → vision, acil durdurma (Ctrl+Alt+Q) | ✅ (varsayılan kapalı, açık onayla etkinleşir) |
| Alt ajanlar (araştırma / kod / test / inceleme), paralel salt okunur ajanlar, dosya kilidiyle çakışma kontrolü | ✅ (sahte modelle) |
| Proje hafızası (Ayarlar → Hafıza, `memory_save`), otomatik ve elle bağlam sıkıştırma, ilgili dosya önerisi | ✅ |
| MCP sunucuları (stdio / HTTP): ekleme, durum, araç listesi, şifreli sırlar, izin motoru entegrasyonu | ✅ (gerçek stdio MCP test sunucusuyla) |
| İzin modları (Onay iste / Otomatik / İzinleri atla; oturum, proje, genel), Bypass onay diyaloğu | ✅ |
| İzin kuralları (komut öneki / glob), izinli ve yasaklı dizinler, işlem geçmişi, sıfırlama | ✅ |
| Geri alma (tek değişiklik / oturumun tamamı, çakışma kontrolü), otomatik ve elle Git checkpoint | ✅ |
| Uygulama içinden model indirme/silme | ⬜ Aşama 2 devamı |
| Windows installer | ⬜ Aşama 8 (`electron-builder.yml` hazır, doğrulanmadı) |

## Kabul testleri
| # | Senaryo | Durum |
|---|---|---|
| 1 | Uygulama açılır, proje klasörü seçilir | ✅ e2e |
| 2 | Yerel Gemma modeli cevap verir | 🟡 Akış sahte Ollama sunucusuyla doğrulandı; bu makinede Ollama/LM Studio kurulu olmadığından gerçek Gemma ile denenmedi |
| 3 | Model proje dosyalarını okur | ✅ birim + e2e (sahte model) |
| 4 | Yeni dosya oluşturur | ✅ birim + e2e (sahte model, arayüzden onay) |
| 5 | Var olan dosyayı düzenler | ✅ birim + e2e (sahte model) |
| 6 | Değişikliklerin diff'i gösterilir | ✅ e2e (araç kartı + Monaco diff editörü) |
| 8 | Terminal komutu çalıştırılır, çıktı modele döner | ✅ birim + e2e |
| 9 | Hata alınca analiz edip yeniden dener | 🟡 Döngü doğrulandı (başarısız komut → dosya oluştur → tekrar çalıştır, senaryolu modelle); gerçek modelin muhakemesi denenmedi |
| 12 | Uzun çalışan terminal işlemi durdurulur | ✅ birim + e2e (`ping -t` / `Start-Sleep 600`) |
| 14 | Yeniden başlatmada oturumlar korunur | ✅ birim + e2e (araç kartları dahil) |
| 7 | Auto ve Bypass'ta normal proje işlemleri gereksiz izin istemeden yapılır | ✅ birim (mod matrisi + ajan) + e2e (Bypass diyaloğu → onaysız görev) |
| 15 | Bypass açıkken bile korunan işlemler engellenir | ✅ birim (her modda 8 korunan komut, kuralla açılamama) + e2e |
| 10 | OpenRouter modeline geçiş | ✅ birim + e2e (sahte OpenRouter sunucusu: anahtar doğrulama, katalog, onay, streaming yanıt, maliyet). Gerçek OpenRouter ile sohbet sizin anahtarınızla denenmeli; gerçek katalog (470 model) uygulama içinden alınabildi |
| 11 | API anahtarı şifreli saklanır | ✅ birim + e2e (DPAPI; veritabanı ve veri klasörünün tüm dosyalarında düz metin anahtar aranır, bulunmaz) |
| 13 | Bilgisayar kontrolüyle test uygulamasında işlem | ✅ birim (gerçek WinForms test uygulaması: alana yazma, düğmeye basma, parola alanı engeli; gerçek Edge'de form doldurma/gönderme) + e2e (arayüzden etkinleştirme → ajan → test uygulaması "Kaydedildi") |

## Güvenlik özeti
- Renderer: `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, üretimde sıkı CSP, dış gezinme engelli.
- IPC: kanal beyaz listesi + gönderen frame doğrulaması + her çağrıda Zod şeması. Renderer dosya yolu göndermez (proje kökü OS diyaloğundan, terminal dizini proje kaydından gelir).
- Yol doğrulama (`src/main/security/paths.ts`): realpath, junction/symlink kaçışı, `..`, UNC/cihaz yolları, ADS, hassas dosyalar (`.env`, anahtarlar).
- Sırlar: `safeStorage` (DPAPI); şifreleme yoksa kaydedilmez. Loglarda anahtar maskeleme.

Ayrıntılar: [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md)

## Dokümanlar
[PRD](docs/CODEPARTNER_PRD.md) · [Mimari](docs/ARCHITECTURE.md) · [Yol haritası](docs/DEVELOPMENT_ROADMAP.md) · [Güvenlik](docs/SECURITY_MODEL.md) · [Veritabanı](docs/DATABASE_SCHEMA.md) · [Sağlayıcılar](docs/PROVIDER_ARCHITECTURE.md) · [Araçlar](docs/TOOL_REGISTRY.md)
