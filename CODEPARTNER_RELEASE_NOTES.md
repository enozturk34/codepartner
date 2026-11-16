# CodePartner 1.0.0 — Sürüm Notları

Tarih: 2026-11-16 · Önceki sürüm: 0.5.0 · Platform: Windows 10/11 x64 · Kurulum dosyası: `CodePartner-Setup-1.0.0.exe` (NSIS, kullanıcı başına kurulum)

1.0.0 bir **son kalite kontrol** sürümüdür: yeni özellik eklenmedi. Mevcut sistemler baştan sona denetlendi, bulunan hatalar düzeltildi ve gerçek modeller, gerçek GPU ve gerçek kurulumla test edildi.

## Düzeltmeler
- **Uzun yanıtlar artık yarıda kesilmiyor.** Model akışında 120 saniyelik bağlantı zaman aşımı yanıtın tamamına uygulanıyordu; 2 dakikadan uzun süren her yanıt (uzun kod yazan yerel model, yavaş bulut model) "The operation was aborted due to timeout" hatasıyla kesiliyordu. Artık bağlantı süresi yalnızca yanıt başlayana kadar geçerli; yanıt sırasında 3 dakika hiç veri gelmezse "Akış koptu" hatası verilir. Gerçek Orchestrator testindeki kararsız plan onayı adımı (S10) bu düzeltmeyle geçti.
- **Yanıt vermeyen bulut model tekrar tekrar seçilmiyor.** Akıllı yönlendirme (Intelligent), zaman aşımına uğrayan bir bulut modelini 15 dakika boyunca otomatik seçmez ve bir sonraki uygun modele geçer. Manual modda seçtiğiniz model değiştirilmez; yerel modeller etkilenmez.
- **Kapanışta artık süreç kalmıyor.** Creative Studio'dan başlatılan oluşturma ve sağlık kontrolü işleri uygulama kapanırken iptal edilir; oluşturucu süreç ağacı (Node + headless Chrome) sonlandırılır.
- Gerçek test koşucusu Anthropic anahtarını da uygulamanın şifreli deposundan okur (anahtarı tekrar yapıştırmanız gerekmez).

## Doğrulananlar (özet)
- Birim/entegrasyon: 37 dosya, tümü PASS.
- E2E (kaynaktan): 53/53 PASS — ilk kez **gerçek ComfyUI + Z-Image Turbo** ile arayüzden görsel üretimi ve **gerçek Türkçe ses + FFmpeg** ile video adımları dahil.
- Gerçek modeller: Ollama gemma4:12b ile Orchestrator, Anthropic API (Opus 5.5, önbellek), Claude Code (API anahtarı modu, gerçek araç kullanımı ve iptal), OpenRouter yönlendirici (gerçek çağrı, karar kaydı, maliyet eşleşmesi).
- Kurulum: temiz kurulum, kurulu exe ile E2E, 0.5.0 → 1.0.0 yükseltme, kaldırma ve yeniden kurulum; paketin son kaynak kodunu içerdiği dosya özetleriyle doğrulandı.
Ayrıntı: `CODEPARTNER_FINAL_TEST_REPORT.md`.

## Yükseltme
- 0.5.0 (veya daha eski) kuruluysa yeni kurulum dosyasını aynı klasöre kurun. Ayarlar, şifreli API anahtarları, projeler, oturumlar, sohbet geçmişi ve hafıza korunur. Bu sürümde veritabanı şema değişikliği yoktur (şema 13).
- "CodePartner ile aç" sağ tık menüsü yükseltmede korunur, kaldırmada silinir.
- Otomatik güncelleme yoktur.

## Bilinen sınırlamalar
- **Kurulum dosyası imzasızdır.** İlk çalıştırmada Windows SmartScreen "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir (Ek bilgi → Yine de çalıştır).
- **Claude Code abonelik modu** bu bilgisayarda kapalı (Ayarlar → Claude Agent'ta abonelik modu, beyanlar ve veri onayı sizin kararınız); API anahtarı modu çalışır.
- **OpenRouter ücretsiz modeller:** hesabınızın gizlilik ayarı ücretsiz (girdileri eğitimde kullanabilen) modellerin çoğunu engelliyor; https://openrouter.ai/settings/privacy. Bazı ücretsiz modeller sağlayıcı tarafında hız sınırına (HTTP 429) takılabilir.
- **Görsel düzenleme / stil dönüştürme** yok: ComfyUI kurulumunda yalnızca metinden görsel iş akışı var. Creative Studio bu kategorileri boş ve gerekçesiyle gösterir.
- **Lemo-Opuscar videoları sessizdir** (kütüphanenin ses katmanı entegre değil); Türkçe anlatım için `create_video` hattını kullanın.
- **Ahenk Cep** ses ağırlıkları CC BY 4.0'dır: üretilen sesleri yayımlarken atıf gerekir (metin Ses panelinde).
- Kararsız küçük bulut modelleri bir görevde çok sayıda çağrı yapıp bağlam sınırına ulaşabilir; görev kontrollü hatayla durur. Bulut modellerde oturum/proje bütçesi tanımlamanız önerilir.
- Free Mode terminal komutlarının (ör. `curl` ile ücretli bir API'ye istek) maliyetini denetleyemez; bunlar izin motorundan geçer.
