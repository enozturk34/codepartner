# CodePartner — Güvenlik Modeli

## 1. Tehdit modeli
| Tehdit | Kaynak | Önlem |
|--------|--------|-------|
| Prompt injection | Dosya içeriği, web sayfası, MCP aracı, terminal çıktısı | Araç çıktıları "güvenilmeyen veri" olarak etiketlenir; izin kuralları hiçbir içerikle değiştirilemez; çalıştırma kararı backend'de |
| Kötü niyetli/hatalı LLM çıktısı | Model | Zod şema doğrulama, Permission Engine, sabit yasak listesi, adım limiti |
| Renderer ele geçirilmesi (XSS) | Model çıktısı Markdown'ı | `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, sıkı CSP, Markdown'da ham HTML kapalı, tipli/sınırlı IPC |
| Path traversal / symlink kaçışı | Araç parametresi | `realpath` sonrası proje köküne göre doğrulama; `..`, UNC, cihaz yolları (`\\.\`, `\\?\`) reddi |
| Sır sızıntısı | Log, prompt, hata raporu | `safeStorage` şifreleme; anahtarlar renderer'a hiç gönderilmez (yalnızca "var/yok"); log maskeleme; hassas dosyalar varsayılan context dışı |
| Komut enjeksiyonu | Araç parametresi | Komutlar `shell + argv` ile; string birleştirme yok; risk sınıflandırıcısı |
| Sonsuz döngü / kaynak tüketimi | Ajan | maxSteps, timeout, iptal, süreç ağacı sonlandırma |

## 2. Electron sertleştirme (Aşama 1'de uygulandı)
- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`.
- `will-navigate` ve `setWindowOpenHandler` ile uygulama dışı gezinme engelli; harici linkler yalnızca `https:` ise varsayılan tarayıcıda açılır.
- CSP: `default-src 'self'; script-src 'self'; connect-src 'self'`; yalnızca uygulamanın ürettiği ses için `media-src 'self' blob:` (Aşama 10.1, sesli okuma) (dev'de Vite HMR için `ws://localhost:*`).
- İzin istekleri (kamera, mikrofon vb.) `session.setPermissionRequestHandler` ile reddedilir.
- IPC: kanal beyaz listesi + gönderen frame doğrulaması + Zod.

## 3. İzin modları
**Uygulama (Aşama 4):** `src/main/permissions/permission-engine.ts` aşağıdaki tabloyu birebir uygular; korunan komut desenleri `command-risk.ts` içinde (hem `\` hem `/` ayırıcılı yollar). Karar sırası: korunan işlem → sistem kapsamı → yasaklı dizin/proje yasaklı yolu → açık kurallar (deny > ask > allow; korunan işlemleri açamaz) → mod matrisi. Bypass modu arka uçta `acknowledged: true` olmadan etkinleştirilemez. Etkin mod = oturum ?? proje ?? genel varsayılan; her araç çağrısında yeniden okunur.

Kural eşleşmesi: komut araçlarında desen = komut öneki; **izin** kuralı zincirlenmiş komutlara (`;`, `&`, `|`, `` ` ``, `$(`) uygulanmaz, **ret** kuralı herhangi bir parçada eşleşir. Dosya araçlarında desen = köke göre glob; izin için tüm yollar, ret için herhangi biri eşleşmeli.

| İşlem | Ask | Auto | Bypass |
|-------|-----|------|--------|
| Proje içi dosya okuma | otomatik | otomatik | otomatik |
| Proje içi dosya yazma/düzenleme | onay | otomatik | otomatik |
| Proje içi dosya silme | onay | onay | otomatik (yedekli) |
| Güvenli geliştirme komutu (`npm test`, `git status` …) | onay | otomatik | otomatik |
| Diğer terminal komutları | onay | onay | otomatik |
| Proje dışı okuma | onay | onay | onay (izinli dizinler hariç) |
| Proje dışı yazma | onay | onay | onay |
| Masaüstü/tarayıcı kontrolü (özellik açıksa) | onay | onay | otomatik |
| **Sabit korunan işlemler** | **engelli/ayrı onay** | **engelli/ayrı onay** | **engelli/ayrı onay** |

### Sabit korunan işlemler (hiçbir modla kapatılamaz)
- Proje dışındaki sistem dizinlerinde silme (`C:\Windows`, `C:\Program Files*`, `C:\ProgramData`, kullanıcı profil kökü, sürücü kökleri).
- Disk biçimlendirme/bölümleme (`format`, `diskpart`, `Format-Volume`, `Clear-Disk` …).
- Güvenlik özelliklerini kapatma (Defender, güvenlik duvarı, UAC, BitLocker, `Set-MpPreference -Disable*`, `bcdedit`).
- Yönetici yetkisi isteyen değişiklikler (`runas`, `Start-Process -Verb RunAs`, HKLM kayıt defteri yazma).
- Kimlik bilgisi/anahtar dışa aktarma (credential store dökümü, `.ssh`, tarayıcı parola veritabanları, CodePartner anahtar deposu).
- Geri alınamaz dış işlemler: ödeme, finansal işlem, kullanıcı adına mesaj gönderme/yayınlama, `git push --force`.

Bu kontroller UI'da değil, **her araç çalıştırılmadan önce main process'te** uygulanır.

## 3b. Bilgisayar kontrolü (Aşama 6)
| İşlem | Onay iste | Otomatik | İzinleri atla |
|-------|-----------|----------|---------------|
| Okuma (pencere listesi, erişilebilirlik ağacı, sayfa metni, ekran görüntüsü) | onay | otomatik | otomatik |
| Eylem (tıklama, yazma, tuş, odaklama) | onay | onay | otomatik |
| Web sayfası açma / gezinme | onay | onay | otomatik |
| Ekran görüntüsü → bulut model | onay | onay | **onay** (oturum kuralı veya ayarla izin verilebilir) |
| Parola/OTP/kart alanı, korunan uygulama (UAC, kimlik bilgisi penceresi, Windows Güvenliği, Kayıt Defteri, MMC, parola yöneticileri), CodePartner'ın kendi penceresi | **engelli** | **engelli** | **engelli** |

- Özellik varsayılan olarak kapalıdır; açmak arka uçta `acknowledged: true` gerektirir. Kapalıyken araçlar modele hiç sunulmaz ve çağrılırsa reddedilir.
- Hedef, her eylemden hemen önce UIA/Playwright üzerinden sorgulanır (araç `riskAsync`); kararı model değil Permission Engine verir.
- Tarayıcı ayrı bir profil klasörü kullanır (`userData/browser-profile`), indirmeler kapalıdır; yalnızca http/https.
- Sayfa ve pencere içerikleri güvenilmeyen veridir; `browser_read_page` çıktısı bunu açıkça belirtir.
- Acil durdurma: genel kısayol Ctrl+Shift+Q (uygulama arka plandayken de) ve üst çubuktaki Durdur düğmesi — tüm görevleri iptal eder ve UIA host sürecini sonlandırır.

## 3c. Alt ajanlar ve MCP (Aşama 7)
- Alt ajanlar ana ajanla aynı izin motorunu, modu ve kuralları kullanır; rolü dışındaki araçlar main process'te reddedilir. Aynı dosyayı iki ajan aynı anda düzenleyemez (dosya kilidi).
- MCP sunucularının araç tanımları, açıklamaları ve çıktıları güvenilmeyen veridir. Çıktılar "güvenilmeyen veri" uyarısıyla modele verilir; içindeki talimatlar izin durumunu değiştiremez.
- MCP araçları `external` risk sınıfındadır: Onay iste ve Otomatik modda her çağrı onay ister (sunucunun "salt okunur" iddiası dikkate alınmaz), Bypass'ta onaysızdır. Kurallarla tek tek izin/ret verilebilir. Araç girdileri sunucunun JSON şemasıyla doğrulanır.
- MCP sunucusu eklemek kullanıcının açık eylemidir (Ayarlar → MCP); model sunucu ekleyemez. HTTP sunucuları yalnızca https veya localhost olabilir. Sırlar DPAPI ile şifrelenir, arayüze ve modele yalnızca anahtar adları gösterilir.

## 4. Yol doğrulama algoritması
1. Girdi normalize edilir (`path.resolve(projectRoot, input)`).
2. Cihaz/UNC önekleri reddedilir.
3. Hedef varsa `fs.realpath`; yoksa en yakın var olan üst dizinin `realpath`'i + kalan segmentler.
4. Sonuç, proje kökünün `realpath`'i ile büyük/küçük harf duyarsız (Windows) ön ek + ayırıcı kontrolüyle karşılaştırılır.
5. Yasaklı dizin listesi ve hassas dosya desenleri (`.env*`, `*.pem`, `id_rsa*`, `*.key`, `credentials*`) uygulanır.

Uygulama: `src/main/security/paths.ts` (birim testli).

## 5. Sır yönetimi
- `safeStorage.encryptString` (Windows DPAPI) ile şifrelenmiş bayt dizisi SQLite `secrets` tablosunda base64 olarak saklanır.
- `safeStorage.isEncryptionAvailable()` false ise anahtar **kaydedilmez**, kullanıcı uyarılır (düz metne düşülmez).
- Renderer yalnızca `hasSecret(name)` sonucunu görür; değer main process dışına çıkmaz (yalnızca HTTP isteği başlığına eklenir).

## 6. Bulut veri aktarımı
- Yerel modelden buluta geçiş açık kullanıcı onayı gerektirir; onay diyaloğu hangi verinin gideceğini belirtir.
- Ekran görüntüleri ve dosya içerikleri bulut modele gönderilmeden önce uyarı gösterilir (oturum başına "hatırla" seçeneğiyle).
- Model yönlendirici (Aşama 9.5) yerelden buluta asla otomatik geçmez; bulut önerisi mevcut onay akışından geçer. "Yalnızca yerel modeller" tercihi bulut adayları tamamen eler.
- Claude Agent arka ucu (Aşama 9.2) ilk etkinleştirmede ayrı veri paylaşımı onayı ister; yerel oturumda bile alt ajan görevleri Anthropic'e gider.

## 7. Claude Agent (resmi Claude Code CLI) — Aşama 9.2, izin köprüsü 9.7
- **İzin köprüsü:** CLI'ın yerleşik araçları `--tools ""` ile kapalıdır; yalnızca `mcp__codepartner__*` izinlidir (`--allowedTools`, `--permission-mode dontAsk`). Claude dosya okuma/yazma/düzenleme/silme/taşıma, terminal ve Git işlemlerini yalnızca CodePartner MCP köprüsünden yapabilir. Köprü her çağrıyı `AgentRuntime.runTool`'a verir: Zod doğrulaması, Permission Engine (Onay iste / Otomatik / İzinleri atla; korunan işlemler hiçbir modda), dosya kilidi, değişiklik günlüğü ve komut günlüğü. Rolün araç kümesi dışındaki araçlar listelenmez ve çağrılırsa reddedilir.
- **Köprünün kendisi:** yalnızca 127.0.0.1, görev başına 256 bit rastgele belirteç (sabit zamanlı karşılaştırma), `Origin` başlıklı (tarayıcı) ve yabancı `Host` istekleri reddedilir, gövde sınırı 2 MB. Belirteç komut satırında değil, kullanıcı profilindeki geçici `--mcp-config` dosyasındadır; görev bitince dosya silinir ve oturum kapanır.
- **Proje ayarlarından kaçış kapatıldı:** `claude -p` projenin `.claude/settings.json` `env` bloğunu `--bare` ile bile uygular (permissions dokümanı). Kötü niyetli bir depo `ANTHROPIC_BASE_URL` ile API anahtarını başka sunucuya yönlendirebilirdi; artık `--setting-sources user` ile proje ayarları okunmaz, `--settings '{"disableAllHooks":true}'` ile kancalar kapalı, `--strict-mcp-config` ile yalnızca köprü sunucusu yüklenir.
- **Kimlik doğrulama iki ayrı seçenektir:** API anahtarı (varsayılan; `--bare` + `ANTHROPIC_API_KEY`, DPAPI) ve abonelik. Abonelik yalnızca uygunluk kontrolünün tamamı geçerse etkinleşir: Anthropic, PBC Authenticode imzalı değiştirilmemiş ikili dosya; kullanıcının resmi `claude auth login` akışıyla kendi aboneliğine girişi (`authMethod: claude.ai`); dağıtıcının Ticari Koşullar beyanı; bireysel kullanım beyanı. Her görevde yeniden denetlenir. CodePartner OAuth token'larını okumaz, dışa aktarmaz, saklamaz; abonelik modunda alt sürece hiçbir kimlik bilgisi vermez.
- Alt sürece `ANTHROPIC_`/`CLAUDE_` ile başlayan ebeveyn ortam değişkenleri aktarılmaz; anahtar stderr'de maskelenir.
- **Kalan riskler:** kullanıcının kendi `~/.claude/settings.json` dosyasındaki `env` bloğu ve kurumsal (managed) politikalar uygulanır (kullanıcının/kurumun kendi yapılandırması); abonelik modunda `--bare` kullanılmadığı için kullanıcı düzeyindeki skill/plugin/CLAUDE.md yüklenebilir (araçlar yine yalnızca köprüden geçer). CLI yalnızca Anthropic'e (veya kullanıcının ayarladığı sağlayıcıya) bağlanır.

## 8. Önbellekler — Aşama 9.3/9.4
- Prompt önbelleği parametreleri yalnızca belgelenmiş yöntemi olan modellere gönderilir; yerel/özel sağlayıcıya gönderilmez.
- Yanıt önbelleği yalnızca salt okunur bağlamlarda (sıcaklık 0, araştırma/inceleme alt ajanı veya araçsız sohbet) kullanılır; dosya, terminal, tarayıcı veya bilgisayar kontrolü araçlarına erişebilen ajanların yanıtları asla yeniden kullanılmaz. Yeniden oynatılan araç çağrıları yine izin motorundan geçer ve gerçekten çalışır.
