# CodePartner

[English](#english) · [MIT lisansı](LICENSE) · [Katkı](CONTRIBUTING.md) · [Güvenlik bildirimi](SECURITY.md)

Windows 11 için Türkçe arayüzlü masaüstü AI kodlama ajanı (Electron + React + TypeScript). Yerel modellerle (Ollama, LM Studio), Claude Code ile (abonelik veya Anthropic API anahtarı) ve bulut modellerle (OpenRouter, OpenAI uyumlu özel sağlayıcılar) çalışır.

**Sürüm 2.1.3** · Değişiklikler: [CHANGELOG.md](CHANGELOG.md)

## Öne çıkanlar
- **Ajan:** Proje dosyalarını okur, oluşturur, düzenler; terminal ve Git komutları çalıştırır; büyük görevleri alt ajanlara böler; isteğe bağlı olarak tarayıcıyı (Playwright) ve Windows uygulamalarını (UI Automation) kullanır. Her araç çağrısı izin motorundan geçer; değişiklikler diff olarak görünür ve geri alınabilir.
- **Çalışma modları:** Manual (seçtiğiniz tek model), Intelligent (Merkezi Orchestrator + model yönlendirici görev başına model seçer), Free (yalnızca yerel ve fiyatı $0 doğrulanmış modeller; ücretli çağrı main süreçte engellenir).
- **İzin modları:** Onay iste · Otomatik · İzinleri atla (açık onayla; korunan işlemler her modda engelli). Yazma kutusunda Shift+Tab: Onay iste ↔ Otomatik.
- **Claude Code:** Model seçicide Fable/Opus/Sonnet/Haiku; tek tıkla Abonelik ↔ API. Abonelik modu yalnızca uygunluk kontrolleri geçince açılır; CodePartner Claude OAuth token'larını okumaz.
- **Ekler ve ses:** Sohbete resim, PDF, Word (.docx) ve metin dosyası eklenir (ataş, sürükle-bırak, Ctrl+V). Sesli mesaj bilgisayardaki Whisper ile yerelde yazıya çevrilir.
- **Medya:** Yerel görsel üretimi (ComfyUI + Z-Image Turbo), Türkçe ses (EMA Lightning, Ahenk Cep), anlatımlı video (FFmpeg), Creative Studio (mg-styles-15, Lemo-Opuscar).
- **Kaynak yöneticisi:** GPU/VRAM/CPU/RAM izleme, yerel model ve medya işleri için ortak zamanlayıcı; aktif görevi olan model boşaltılmaz.
- **Kullanım ve maliyet:** Kenar çubuğunda Kullanım (Claude aboneliği kotası, Claude API ve OpenRouter harcaması/bakiyesi); bulut modellerine yanıt başına çıktı sınırı (varsayılan 16K token); bütçeler.
- **MCP:** Genel ve proje (`.mcp.json`, onaylı) sunucuları; Skills (`.codepartner/skills`, `.claude/skills`) ve özel `/` komutları.
- **WSL Desteği:** Terminalde WSL kabuğu seçilebilir; yollar Windows/WSL arasında otomatik çevrilir.
- **Sınırsız Adım:** Agent ayarlarından "Maksimum adım" 0 olarak ayarlanabilir (sonsuz döngü koruması kalkar).
- **Akış Zaman Aşımı:** Sağlayıcıdan 180 sn veri gelmezse "akış koptu" hatası (eski 120 sn bağlantı zaman aşımı düzeltildi).
- **Bağlam Kırpma:** İstek token sayısı modelin bağlam penceresini aşıyorsa otomatik kırpılır (4096 token hatası önlenir).
- **En Alta Kaydır:** Sohbet listesinde yukarıdaysanız sağ altta "En alta kaydır" butonu görünür; yeni mesaj gelince otomatik kaymaz.
- **Otomatik Güncelleme:** Ayarlar → Güncellemeler'den GitHub Releases'den yeni sürüm denetlenir, indirilir ve bir tıkla kurulur.

## Kurulum
1. [Sürümler sayfasından](https://github.com/enozturk34/codepartner-releases/releases/latest) `CodePartner-Setup-<sürüm>.exe` dosyasını indirip çalıştırın. Eski sürümün üzerine kurulduğunda ayarlar, şifreli anahtarlar, projeler ve sohbetler korunur.
2. Kurulum dosyası imzasızdır; Windows SmartScreen uyarısında **Ek bilgi → Yine de çalıştır**.
3. Gezgin'de "CodePartner ile aç": Ayarlar → Genel.

### Model motorları
CodePartner model indirmez:
- **Ollama:** `ollama pull gemma4:12b` · `http://localhost:11434`
- **LM Studio:** Developer → Start Server · `http://localhost:1234/v1`
- **OpenRouter:** Ayarlar → OpenRouter → API anahtarı
- **Claude Code:** [resmi CLI](https://docs.claude.com/en/docs/claude-code), sonra Ayarlar → Claude Agent (abonelik için terminalde `claude auth login` ile Claude hesabınızla giriş)

## Geliştirme
Gereksinimler: Windows 11 x64, Node.js ≥ 22.12.
```bash
npm install
npm run dev          # geliştirme (HMR)
npm run build        # üretim derlemesi → out/
npm start            # derlenmiş uygulamayı aç
npm run dist         # NSIS kurulum dosyası → release/
```

## Testler
```bash
npm run typecheck
npm run isolated -- npx vitest run                  # birim/entegrasyon
npm run build && npm run isolated -- npm run test:e2e   # uçtan uca (gerçek Electron, sahte model sunucusu)
npm run dist:dir && npm run isolated -- npm run test:e2e:packaged   # aynı E2E, paketlenmiş exe ile
npx vitest run -c vitest.live.config.mts tests/live/<test>.live.test.ts   # gerçek ortam testleri (Ollama, Whisper, Claude, GPU…)
npm run test:real -- <openrouter|anthropic|claude|router> --max-usd 0.10     # gerçek sağlayıcı testleri (anahtar uygulamanın şifreli deposundan)
npm run isolated -- node tests/e2e/release.e2e.mts --old <eski-setup.exe>     # kurulum yaşam döngüsü
```
- `npm run isolated -- <komut>` pencere açan testleri görünmeyen bir Windows masaüstünde (`WinSta0\CodePartnerTest`) çalıştırır; ekranınızı kullanmaz.
- E2E geçici bir veri klasörü (`CODEPARTNER_USER_DATA`) ve sahte OpenAI uyumlu sunucu kullanır; gerçek verinize dokunmaz. Ekran görüntüleri `tests/e2e/screenshots/`.
- Gerçek ortam testleri ortam yoksa atlanır (sahte başarı üretilmez); sonuçlar `tests/live/last-*.json` dosyalarına yazılır.

## Veri konumları
- `%APPDATA%\CodePartner\codepartner.db`: projeler, oturumlar, mesajlar, ayarlar, şifreli anahtarlar (SQLite)
- `backups\` geri alma yedekleri · `attachments\` ekran görüntüleri · `chat-attachments\` sohbet ekleri · `runtimes\` yerel ses/görsel ortamları

## Güvenlik özeti
- Renderer: `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, sıkı CSP; tek izin istisnası ana pencerenin yalnızca mikrofon erişimi (sesli mesaj).
- IPC: kanal beyaz listesi, gönderen frame doğrulaması, her çağrıda Zod şeması.
- Model çıktısı, web sayfası, MCP içeriği ve eklenen belgeler güvenilmeyen veridir; her araç çağrısı izin motorundan geçer.
- Sırlar `safeStorage` (DPAPI) ile şifreli; modele gönderilmez, loglarda maskelenir.

Ayrıntı: [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md)

## Bilinen sınırlamalar
- Kurulum dosyası imzasız; Windows SmartScreen uyarısı verebilir (kod imzalama için [docs/CODE_SIGNING.md](docs/CODE_SIGNING.md) bakınız).
- Free Mode, ajanın terminalde çalıştırdığı komutların maliyetini denetleyemez (komutlar yalnızca izin motorundan geçer).
- Claude Code (CLI) yolunda resimler modele iletilemez; belgeler iletilir.
- Sesli mesaj, bilgisayarda kurulu bir faster-whisper ortamı, önbellekte Whisper modeli ve FFmpeg gerektirir.
- Komut sınıflandırıcı desen tabanlı bir güvenlik ağıdır, kum havuzu değildir.

## Dokümanlar
[PRD](docs/CODEPARTNER_PRD.md) · [Mimari](docs/ARCHITECTURE.md) · [Yol haritası](docs/DEVELOPMENT_ROADMAP.md) · [Güvenlik](docs/SECURITY_MODEL.md) · [Veritabanı](docs/DATABASE_SCHEMA.md) · [Sağlayıcılar](docs/PROVIDER_ARCHITECTURE.md) · [Araçlar](docs/TOOL_REGISTRY.md) · [Önerilen modeller](docs/RECOMMENDED_MODEL_INSTALLATIONS.md) · [Kod İmzalama](docs/CODE_SIGNING.md)

## Katkı ve lisans
Katkılara açıktır; başlamadan önce [CONTRIBUTING.md](CONTRIBUTING.md) dosyasını okuyun. Kod [MIT lisansı](LICENSE) ile dağıtılır: kullanabilir, değiştirebilir ve paylaşabilirsiniz.

CodePartner bağımsız bir projedir; Anthropic veya diğer model sağlayıcılarıyla bağlantılı değildir. Kullandığınız model ve hizmetlerin kendi koşulları geçerlidir.

## English
CodePartner is a desktop AI coding agent for Windows 11 (Electron + React + TypeScript) with a Turkish and English interface. It works with local models (Ollama, LM Studio), Claude Code (your own subscription or an Anthropic API key) and cloud models (OpenRouter, OpenAI-compatible providers).

- **Download:** [latest release](https://github.com/enozturk34/codepartner-releases/releases/latest). The installer is unsigned, so Windows SmartScreen may warn: **More info → Run anyway**.
- **Build from source:** Windows 11 x64, Node.js ≥ 22.12, then `npm install` and `npm run dev`.
- **Contribute:** see [CONTRIBUTING.md](CONTRIBUTING.md). Issues and pull requests in English are welcome.
- **License:** [MIT](LICENSE). This is an independent project, not affiliated with Anthropic or any model provider.
