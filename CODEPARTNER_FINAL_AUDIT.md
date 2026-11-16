# CodePartner 1.0.0 — Son Denetim (düzeltmelerden sonra)

Tarih: 2026-11-16 · Başlangıç denetimi: `CODEPARTNER_FINALIZATION_AUDIT.md` · Testler: `CODEPARTNER_FINAL_TEST_REPORT.md` · Güvenlik: `CODEPARTNER_SECURITY_REPORT.md`

Sınıflar: COMPLETE · PARTIAL · BROKEN · MOCK ONLY · NOT TESTED · BLOCKED.

## 1. Bulunan ve giderilen sorunlar
| # | Sorun | Önce | Sonra | Kanıt |
|---|---|---|---|---|
| A1 | Akışta 120 sn bağlantı zaman aşımı tüm yanıtı kesiyordu; kopan akış algılanmıyordu | BROKEN | COMPLETE | 4 gerçek-HTTP testi; gerçek S10 PASS (önce kararsız FAIL); gerçek R5b "Akış koptu" doğru algılandı |
| A2 | Kapanışta Creative Studio işleri iptal edilmiyordu (artık süreç) | BROKEN | COMPLETE | Birim testi; tüm gerçek testlerden sonra artık süreç 0 |
| A5 | Yanıt vermeyen bulut model her görevde yeniden seçiliyordu | BROKEN (gerçek R5'te bulundu) | COMPLETE | Birim testi; gerçek R5b PASS |
| A6 | Gerçek test koşucusu Anthropic anahtarını kullanıcıdan istiyordu | PARTIAL | COMPLETE | Anthropic + Claude Code gerçek testleri DPAPI deposundan |
| A7 | Claude Code ve S7 gerçek testleri 10.6'dan beri yanlış modda (Manual) çalışıyordu: Claude CLI hiç çağrılmıyordu | Test düzeneği bozuk | Düzeltildi | Claude Code 11 PASS (gerçek araç kullanımı) |
| A8 | Kurulum testinde paketin son kaynağı içerdiği yalnızca elle doğrulanıyordu (0.3.0 eski kod sorunu) | NOT TESTED | COMPLETE | `release.e2e.mts`: 101 dosya SHA-256 birebir |
| A3 | `dompurify` kritik uyarı (monaco) | — | Kalan risk (istismar yolu yok, güncelleme indirme ister) | Güvenlik raporu K3 |
| A4 | Electron sigortaları kapalı değil | — | Kalan risk | Güvenlik raporu K2 |

## 2. Özellik sınıflandırması (son durum)
| Alan | Özellik | Sınıf |
|---|---|---|
| Çekirdek | IPC güvenliği, pencere sertleştirmesi, tipler, dosya sınırları, geçmiş/kalıcılık, proje/workspace, değişiklik takibi, git araçları, terminal izinleri, log maskeleme, ayar kalıcılığı, yeniden açılış | COMPLETE |
| Çekirdek | Kapanışta süreç temizliği | COMPLETE (A2) |
| Çekirdek | Windows bildirim görünümü | PARTIAL (mantık test edildi, görünüm NOT TESTED) |
| Orchestrator | Analiz, plan, uzman seçimi, bağımlılık, birleştirme, kontrol, başarısız alt görev, plan onayı, bağlam sınırı, izin motoru | COMPLETE (gerçek 10/12 PASS) |
| Orchestrator | Merkezi model değişimi (gerçek) | NOT TESTED (sağlayıcı 429; istek yönlendirmesi gerçek kanıtla doğru) |
| Orchestrator | Alt ajan iptali (gerçek) | NOT TESTED (mock PASS) |
| Router | Gerçek katalog, yetenek, maliyet, VRAM, erişilebilirlik, hesap engeli, yanıt vermeyen model, gerçek çağrı + maliyet eşleşmesi | COMPLETE (gerçek) |
| Router | Sabit rol (gerçek) | NOT TESTED (mock PASS) |
| Modlar | Manual, Intelligent | COMPLETE (gerçek + mock) |
| Modlar | Free (backend engeli, $0, yerel) | COMPLETE (gerçek F1–F4) |
| Modlar | Free ücretsiz bulut sohbeti (F5) | NOT TESTED (onay gerekir) / kısmen BLOCKED (hesap gizlilik ayarı) |
| Sağlayıcı | Ollama | COMPLETE (gerçek) |
| Sağlayıcı | OpenRouter | COMPLETE (gerçek) |
| Sağlayıcı | Anthropic API | COMPLETE (gerçek) |
| Sağlayıcı | Claude Code — API anahtarı | COMPLETE (gerçek) |
| Sağlayıcı | Claude Code — abonelik | BLOCKED (kullanıcı tarafı) |
| Sağlayıcı | LM Studio | MOCK ONLY (hizmet bu bilgisayarda çalışmıyor) |
| Donanım | GPU/VRAM/CPU/RAM ölçümü, yükleme/boşaltma, tahmin, kuyruk, aktif modeli koruma | COMPLETE (gerçek) |
| Creative | mg-styles-15 | COMPLETE (gerçek) — MIT |
| Creative | Lemo-Opuscar | PARTIAL: görüntü COMPLETE (gerçek, MIT); ses katmanı yok (video sessiz) |
| Creative | ComfyUI + Z-Image Turbo | COMPLETE (gerçek) — model Apache-2.0 (sabitlenmiş revizyon `6fc90a3`), ComfyUI GPL-3.0 ayrı süreç, dağıtılmaz |
| Creative | EMA Lightning TTS | COMPLETE (gerçek) — Apache-2.0 (paket + model kartı) |
| Creative | Ahenk Cep TTS | COMPLETE (gerçek) — ağırlıklar CC BY 4.0 (ticari kullanım atıfla serbest), çıkarım kodu Apache-2.0 |
| Creative | FFmpeg video hattı (16:9 / 9:16 / 1:1, altyazı, Türkçe anlatım) | COMPLETE (gerçek) — sistem FFmpeg'i `--enable-gpl` derlemesi, CodePartner ile dağıtılmaz |
| Creative | Kompozisyon analizi (vision) | COMPLETE (gerçek) |
| Creative | Görsel düzenleme / stil dönüştürme | Yok (arayüzde gerekçesiyle boş) |
| Arayüz | Sohbet, model/mod seçimi, Ajan Merkezi, Creative Studio, Model Manager, Kaynaklar, kullanım/maliyet, proje, ayarlar | COMPLETE (E2E 53/53) |
| Sürüm | NSIS installer, kaldırma, yeniden kurulum, 0.5.0'dan yükseltme | COMPLETE (gerçek) |
| Sürüm | Kod imzası | Yok (imzasız) |
| Sürüm | Otomatik güncelleme | Yok (tasarım; elle kurulum) |

## 3. Lisans özeti (ticari kullanım)
| Bileşen | Lisans | Ticari kullanım | Doğrulama |
|---|---|---|---|
| mg-styles-15 | MIT | Evet | Diskteki `LICENSE` (10.8) |
| Lemo-Opuscar | MIT | Evet | Diskteki `LICENSE` (10.8) |
| Z-Image Turbo (Comfy-Org, rev. `6fc90a3`) | Apache-2.0 | Evet | Hugging Face model kartı (bugün) |
| ComfyUI | GPL-3.0 | Ayrı süreç olarak kullanım serbest; CodePartner ile birlikte dağıtılmıyor | 10.2 |
| EMA Lightning 1.1.2 | Apache-2.0 | Evet | Paket `METADATA` + `LICENSE`, model kartı (bugün) |
| Ahenk Cep ağırlıkları (rev. `345c4cb`) | CC BY 4.0 | Evet, **atıf zorunlu** | Model kartı (bugün); atıf metni Ses panelinde |
| Ahenk çıkarım kodu (`8981df9`) | Apache-2.0 | Evet | GitHub lisans API'si (bugün; yerel kurulumda lisans dosyası yok) |
| FFmpeg 9.0.2 (gyan.dev) | GPL (`--enable-gpl`) | Ayrı araç olarak kullanım serbest; dağıtılmıyor | `ffmpeg -version` |
| gemma4:12b | Apache-2.0 | Evet | Ollama `/api/show` lisans alanı (bugün) |
Belirsiz kalan lisans yok; tek koşul Ahenk Cep seslerinde atıf.
