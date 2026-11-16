# CodePartner 1.0.0 — Sürüm Raporu

Tarih: 2026-11-16 · Dal: `main` · Önceki sürüm: 0.5.0 (`005a0dd`) · Durum: **Stable** (kriterler §2)

**Kurulum dosyası:** `C:\Users\oztur\Desktop\codepartner\release\CodePartner-Setup-1.0.0.exe` (git dışı)
128 254 132 bayt · SHA-256 `CD95CFE7DD69D389589A4A9AA9796463487343A9B192CE1F9590A2DDDBD161C7` · **imzasız** (`Get-AuthenticodeSignature` → `NotSigned`): Windows SmartScreen ilk çalıştırmada uyarı gösterir.

Ayrıntılı belgeler: `CODEPARTNER_FINALIZATION_AUDIT.md` (başlangıç denetimi) · `CODEPARTNER_FINAL_AUDIT.md` · `CODEPARTNER_FINAL_TEST_REPORT.md` · `CODEPARTNER_SECURITY_REPORT.md` · `CODEPARTNER_RELEASE_NOTES.md`.

## 1. Soruların cevapları
| Soru | Cevap |
|---|---|
| **Kullanıma hazır mı?** | **Evet.** Kodlama ajanı, yerel modeller (Ollama), OpenRouter, Anthropic API, Claude Code (API anahtarı), Orchestrator, yönlendirici, üç çalışma modu, GPU kaynak yöneticisi ve Creative Studio gerçek ortamda çalıştı; kurulum, yükseltme ve kaldırma gerçek installer'la doğrulandı |
| **Neler tam çalışıyor?** | Çekirdek (IPC, dosya sınırları, kalıcılık, terminal izinleri, değişiklik takibi, git); Orchestrator; Model Router; Manual/Intelligent/Free; Ollama, OpenRouter, Anthropic API, Claude Code API anahtarı modu; GPU kaynak yöneticisi; Z-Image görsel üretimi; EMA ve Ahenk Cep TTS; FFmpeg video (16:9, 9:16, 1:1, altyazı, Türkçe anlatım); mg-styles-15; Lemo-Opuscar (görüntü); kompozisyon analizi; tüm arayüz panelleri |
| **Neler gerçek modelle test edildi?** | gemma4:12b (Orchestrator 10 madde, Free F4, vision, uçtan uca tasarım, yönlendirici R1/R3), Claude Opus 5.5 (Anthropic API 5/5, Claude Code 11/11 + abonelik BLOCKED), OpenRouter (katalog, hesap engeli, yanıt vermeyen model, gerçek çağrı ve maliyet eşleşmesi), Z-Image Turbo, EMA/Ahenk Cep, FFmpeg, gerçek kurulum |
| **Neler yalnızca mock ile test edildi?** | LM Studio (hizmet bu bilgisayarda yok), Orchestrator alt ajan iptali (S9) ve yönlendirici sabit rol (R4) (gerçek model ilgili planı üretmedi), Free Mode'un ücretli fallback engeli ve bozuk seçim kancası senaryoları (gerçek ücretli çağrı yapılmadan doğrulanabilecek en sıkı yol), MCP (gerçek fikstür sunucusu; kullanıcının `unreal-mcp`'si değil) |
| **Eksikler** | Görsel düzenleme/stil dönüştürme (ComfyUI'de iş akışı ve model yok); Lemo-Opuscar ses katmanı; kod imzası; otomatik güncelleme. Hiçbiri varmış gibi gösterilmiyor |
| **Giderilen sorunlar** | (1) 120 sn'den uzun her model yanıtı yarıda kesiliyordu → bağlantı + boşta kalma zaman aşımı; (2) kapanışta Creative Studio süreçleri kalabiliyordu → kapanışta iptal; (3) yanıt vermeyen bulut model her görevde yeniden seçiliyordu → 15 dk dışlama; (4) Claude Code ve S7 gerçek testleri yanlış modda çalışıyordu; (5) gerçek test koşucusu Anthropic anahtarını kullanıcıdan istiyordu; (6) installer'ın son kaynağı içerdiği artık otomatik doğrulanıyor |
| **Kalan sorunlar** | İmzasız paket (SmartScreen); `dompurify` uyarısı (istismar yolu yok, güncelleme onay ister); Electron sigortaları kapalı değil; çıktı token üst sınırı yok (kararsız küçük bulut model bir görevde bağlamı doldurabilir — gerçek R5'te 1 turda görüldü, kontrollü hata, $0.0105); OpenRouter hesap gizlilik ayarı ücretsiz modellerin çoğunu engelliyor (kullanıcı kararı) |
| **Free Mode sıfır maliyeti garanti ediyor mu?** | **API maliyeti için evet** (model ve medya çağrıları): tüm LLM çağrıları tek bir backend kapısından geçer; fiyatı doğrulanamayan her model ücretli sayılır ve engellenir; OpenRouter'a sunucu tarafı `max_price=0` gönderilir; ücretli fallback yolu yoktur; Claude (API ve abonelik) Free'de çalışmaz; medya/yaratıcı/MCP kapıları vardır. Gerçek F1–F4 PASS, F4 maliyet $0. **İstisna:** ajanın terminalde çalıştırdığı komutların (ör. `curl` ile ücretli bir API) maliyeti denetlenemez; bunlar izin motorundan (varsayılan "Onay iste") geçer. Yerel donanım kullanımı (GPU/VRAM/süre) API maliyetinden ayrı gösterilir |
| **Manual doğru mu?** | **Evet.** Model sessizce değişmez: yönlendirme kapalı, yedeğe geçiş yok, alt ajanlar oturum modeliyle, Claude arka ucu kullanılmaz. Gerçek kanıt: merkezi model ayarı farklıyken Manual'da tüm gerçek istekler oturum modeline gitti |
| **Intelligent doğru mu?** | **Evet.** Seçimler gerçek katalog verisiyle (yetenek, bağlam, fiyat, gecikme, VRAM, erişilebilirlik) yapılır ve izlenebilir (karar kaydı, gerekçe, alternatifler, tahmin/gerçek token ve maliyet). Gerçek R1–R3, R5a, R5b, R5 PASS |
| **Creative Studio kullanılabilir mi?** | **Evet.** Görsel üretimi (Z-Image), stilli tasarım/reklam/sosyal medya görseli ve klip (mg-styles, Lemo), TTS/seslendirme, altyazılı yatay/dikey/kare video tek arayüzden; gerçek testler 11/11 + görsel/ses/video. Görsel düzenleme kategorisi gerekçesiyle boş |
| **Kurulum başarılı mı?** | **Evet.** Temiz kurulum, kurulu exe ile E2E 53/53, aynı sürüm üzerine kurulum, kaldırma, yeniden kurulum (veri korundu), 0.5.0 → 1.0.0 yükseltme 9/9; paketteki 101 derleme dosyası yerel son derlemeyle birebir |
| **Uzun kullanıma hazır mı?** | **Evet, sınırlı kanıtla.** 36 dk kesintisiz gerçek Orchestrator turu, akış kopması/zaman aşımı/iptal yönetimi, kapanışta süreç temizliği, tüm gerçek testlerden sonra artık süreç 0 ve GPU temiz. Saatlerce süren bellek/VRAM sızıntı ölçümü yapılmadı |
| **Stable kriterleri karşılandı mı?** | **Evet** (§2) |

## 2. Stable kriterleri
| Kriter | Durum |
|---|---|
| Typecheck ve tüm birim/entegrasyon testleri geçer | ✓ 483/483 |
| E2E (kaynak ve kurulu exe) geçer | ✓ 53/53 + 53/53 (gerçek ComfyUI dahil) |
| Kurulum, kaldırma, yeniden kurulum, önceki sürümden yükseltme geçer; paket son kaynağı içerir | ✓ 10/10, 9/9, 101 dosya birebir |
| Gerçek yerel model, GPU ve medya testleri geçer | ✓ kaynak 7/7, creative 11/11, görsel 3/3, TTS 4/4, video 3/3, Free F1–F4 |
| Gerçek bulut sağlayıcı testleri geçer | ✓ Anthropic 5/5, Claude Code API 11/11, OpenRouter R5 son tur PASS |
| Açık kritik/yüksek güvenlik açığı yok | ✓ (kalan riskler düşük/orta, belgelendi) |
| Free Mode maliyet koruması backend'de | ✓ |
| Açık FAIL olan kritik test yok | ✓ — kalan maddeler NOT TESTED/BLOCKED ve gerekçeli: Claude Code abonelik (kullanıcı kapalı tuttu), F5 (onay gerekir), S7 (sağlayıcı 429), S9/R4 (model davranışı), LM Studio (hizmet yok), uzun süreli sızıntı ölçümü |
Kriter dışı ama bildirilen: paket imzasız; R5'in bir turunda küçük modelin bağlamı doldurması (kontrollü hata).

## 3. Değişiklikler (0.5.0 → 1.0.0)
| Commit | İçerik |
|---|---|
| `47e2b46` | Akış zaman aşımı (bağlantı + boşta kalma), kapanışta yaratıcı iş iptali, yanıt vermeyen bulut modeli dışlama; gerçek test düzeneği düzeltmeleri; `release.e2e.mts` |
| (bu commit) | Sürüm 1.0.0, F4 GPU temizliği, kurulum testinde asar yolu, raporlar, README |
Veritabanı şeması değişmedi (13). Yeni özellik eklenmedi.

## 4. Maliyet ve kaynak
- Ücretli testler (kullanıcı onayı: OpenRouter R5, Anthropic API, Claude Code API; sınır $0.50): toplam **≈ $0.069** (OpenRouter $0.014856 sağlayıcı ölçümü, Anthropic $0.022058, Claude Code $0.031816).
- Anahtarlar yalnızca uygulamanın DPAPI deposundan bellek içinde okundu; hiçbir yere yazılmadı.
- GPU testleri Unreal/Blender kapalıyken yapıldı; test sonunda Ollama'da yüklü model yok, ComfyUI/TTS/headless Chrome/FFmpeg süreci yok.
- Kullanıcının "CodePartner ile aç" kaydı yedeklendi, testten sonra birebir geri yüklendi (bağımsız doğrulandı). Bilgisayarda kurulu CodePartner bırakılmadı.

## 5. Kullanıcı tarafı engeller (BLOCKED — değiştirilmedi)
1. **Claude Code abonelik modu:** CLI Max aboneliğiyle girişli; CodePartner'da abonelik modu, iki beyan ve dataAck kapalı. Açmak kullanıcının kararıdır (Ayarlar → Claude Agent).
2. **OpenRouter gizlilik ayarı:** ücretsiz modellerin çoğu "guardrail restrictions and data policy" ile engelleniyor (https://openrouter.ai/settings/privacy).
3. **Kod imzalama sertifikası** yok.
