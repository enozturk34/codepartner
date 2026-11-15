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
- CSP: `default-src 'self'; script-src 'self'; connect-src 'self'` (dev'de Vite HMR için `ws://localhost:*`).
- İzin istekleri (kamera, mikrofon vb.) `session.setPermissionRequestHandler` ile reddedilir.
- IPC: kanal beyaz listesi + gönderen frame doğrulaması + Zod.

## 3. İzin modları
**Aşama 3'te uygulanan:** yalnızca "Ask" sütunu (`src/main/permissions/permission-engine.ts`) + oturum bazlı "bu araca hep izin ver" (korunan işlemler hariç, bellekte tutulur). Korunan komut desenleri `src/main/permissions/command-risk.ts` içinde; birim testli. Auto/Bypass Aşama 4'te.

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
