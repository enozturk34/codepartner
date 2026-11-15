# CodePartner — Geliştirme Yol Haritası

Durum etiketleri: ✅ tamamlandı (testleri çalıştırıldı) · 🟡 kısmen · ⬜ başlanmadı

| Aşama | Kapsam | Kabul testleri | Durum |
|-------|--------|----------------|-------|
| 0 | Mimari ve dokümantasyon | — | ✅ |
| 1 | Electron/React/TS altyapısı, güvenli IPC, SQLite, sidebar, sohbet, composer, model seçici, ayarlar, terminal paneli | 1, 14, (12 terminal düzeyinde) | ✅ (38 birim + 8 adımlı e2e) |
| 2 | Ollama + LM Studio: algılama, model listesi, streaming sohbet, model değiştirme, model indirme/silme | 2 | 🟡 algılama/liste/streaming/model değiştirme hazır (sahte sunucuyla test edildi); model indirme/silme ve gerçek Gemma 4 testi kaldı |
| 3 | Tool registry, dosya + terminal + Git araçları, Agent Runtime, Monaco + diff | 3, 4, 5, 6, 8, 9 | ✅ (sahte model sunucusuyla; 95 birim + 12 adımlı e2e) |
| 4 | Permission Engine (Ask/Auto/Bypass), yedek/işlem günlüğü, geri alma, Git checkpoint | 7, 15 | ⬜ |
| 5 | OpenRouter (katalog, fiyat, ücretsiz filtre, `openrouter/free`), özel sağlayıcı, safeStorage | 10, 11 | ⬜ |
| 6 | Playwright tarayıcı araçları, Windows UI Automation, ekran görüntüsü + vision | 13 | ⬜ |
| 7 | Multi-agent, proje hafızası, context compression, MCP | — | ⬜ |
| 8 | Birim/entegrasyon/E2E testleri, NSIS installer, README | tümü | ⬜ |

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

## Bilinen sınırlamalar / sonraki adımlar
- **Gerçek modelle doğrulanmadı:** Ajan döngüsü senaryolu sahte modelle test edildi. Gemma 4'ün araçları ne kadar iyi kullandığı Ollama/LM Studio kurulunca denenmeli.
- **Ollama bağlam uzunluğu:** OpenAI uyumlu uç nokta `num_ctx` kabul etmez; Ollama'nın varsayılan bağlamı küçükse uzun araç tanımları kırpılabilir. Aşama 2 devamında Ollama yerel `/api/chat` istemcisi + `num_ctx` ayarı eklenecek.
- **Geri alma (undo)** ve Git checkpoint arayüzü Aşama 4'te; veriler (`file_changes.before_text`) şimdiden kaydediliyor.
- `.gitignore` yalnızca proje kökündeki dosyadan okunur (alt klasör `.gitignore` dosyaları henüz yok).
- `list_processes` yalnızca CodePartner'ın yönettiği terminalleri listeler (işletim sistemi süreç listesi değil).

## Ertelenenler
- **Composer'da dosya/görsel ekleme**: vision desteğiyle birlikte (Aşama 6). Çalışmayan buton eklenmedi.
- **Proje ayarları** bölümü: izin kurallarıyla birlikte Aşama 4'te.
- **Açık tema**: yalnızca koyu tema var.

## Sıralama gerekçesi
- Güvenli IPC ve kalıcılık her şeyin temelidir → Aşama 1.
- Ajan döngüsü bir LLM'e ihtiyaç duyar → yerel sağlayıcılar (Aşama 2) ajandan (Aşama 3) önce.
- İzin motoru araçlarla birlikte tasarlanır ama Aşama 3'te "her şey için onay iste" varsayılanıyla başlar; Aşama 4'te modlar ve kurallar eklenir. Böylece hiçbir aşamada denetimsiz araç çalışmaz.
- Computer Use en riskli alandır; izin motoru olgunlaştıktan sonra eklenir.
