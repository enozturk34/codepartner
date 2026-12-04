# CodePartner — Kod İmzalama ve Açık Kaynak Dağıtım Rehberi

## Sorun: "Bilinmeyen Yayımcı" Uyarısı

Windows'ta imzasız bir `.exe` çalıştırıldığında SmartScreen "Windows kişisel bilgisayarınızı korudu" uyarısı verir. Bu, **kod imzalama sertifikası (Code Signing Certificate)** ile çözülür.

## Çözüm: Açık Kaynak Projeler İçin Ücretsiz İmzalama

### 1. Seçenek: Open Source Code Signing (Sigstore/cosign)

Modern, ücretsiz ve şeffaf bir yaklaşım:

```bash
# cosign kurulumu
go install github.com/sigstore/cosign/v2/cmd/cosign@latest

# İmzalama (keyless - GitHub OIDC ile)
cosign sign-blob --yes --output-signature installer.sig CodePartner-Setup-1.0.10.exe

# Doğrulama
cosign verify-blob --signature installer.sig CodePartner-Setup-1.0.10.exe
```

**Avantajları:**
- Ücretsiz
- Sertifika yönetimi yok (keyless)
- GitHub Actions ile entegre
- Şeffaf doğrulama (Rekor transparency log)

### 2. Seçenek: Windows Authenticode (Geleneksel)

Daha yaygın kabul gören, ancak sertifika maliyeti olan yöntem:

**Ücretsiz/ucuz seçenekler:**
- **SignPath.io** - Açık kaynak projeler için ücretsiz (Microsoft Store sertifikası dahil)
- **SSL.com** - Yıllık ~$60-80 (EV sertifikası için ~$300)
- **Sectigo/Comodo** - Yıllık ~$70-100

**GitHub Actions ile imzalama:**
```yaml
- name: Sign installer
  uses: r0adkll/sign-windows-exe@v1
  with:
    path: release/CodePartner-Setup-${{ github.ref_name }}.exe
    certificate: ${{ secrets.CSC_LINK }}
    password: ${{ secrets.CSC_KEY_PASSWORD }}
    timestamp: http://timestamp.digicert.com
```

## CI/CD Pipeline Entegrasyonu

### GitHub Actions Workflow (`.github/workflows/release.yml`)

```yaml
name: Release

on:
  push:
    tags:
      - 'v*'

permissions:
  contents: write
  packages: write
  id-token: write  # For cosign keyless signing

jobs:
  build:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'

      - run: npm ci
      - run: npm run typecheck
      - run: npm run test
      - run: npm run build
      - run: npm run dist
        env:
          CSC_LINK: ${{ secrets.CSC_LINK }}
          CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}

      - name: Upload installer
        uses: actions/upload-artifact@v4
        with:
          name: installer
          path: release/*.exe

      # Option A: Traditional code signing (if certificate available)
      - name: Sign with Authenticode
        if: env.CSC_LINK != ''
        uses: r0adkll/sign-windows-exe@v1
        with:
          path: release/*.exe
          certificate: ${{ secrets.CSC_LINK }}
          password: ${{ secrets.CSC_KEY_PASSWORD }}

      # Option B: Sigstore keyless signing (always runs)
      - name: Sign with cosign (keyless)
        uses: sigstore/cosign-installer@v3
      - run: cosign sign-blob --yes --output-signature release/CodePartner-Setup-${{ github.ref_name }}.exe.sig release/*.exe

      - name: Create GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          files: |
            release/*.exe
            release/*.exe.sig
            release/latest.yml
            release/*.blockmap
          generate_release_notes: true

      - name: Publish to electron-updater feed
        run: npm run release:publish
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

## Gerekli GitHub Secrets

| Secret | Açıklama | Gerekli mi? |
|--------|----------|-------------|
| `CSC_LINK` | Base64-encoded .pfx sertifika dosyası | Authenticode için evet |
| `CSC_KEY_PASSWORD` | Sertifika parolası | Authenticode için evet |
| `GH_TOKEN` | GitHub token (otomatik sağlanır) | Hayır |

## Sertifika Alma Süreci (Authenticode)

### SignPath.io (Önerilen - Açık kaynak için ücretsiz)

1. https://signpath.io/ adresine git
2. "Sign up for free" → GitHub ile giriş
3. "Add project" → Repository'yi bağla
4. "Request certificate" → Microsoft Trusted Root sertifikası talep et
5. Onaylandıktan sonra CI/CD'ye entegre et

### SSL.com / Sectigo (Ücretli)

1. Sertifika sağlayıcısından "Code Signing Certificate" satın al
2. Kimlik doğrulama (telefon, e-posta, şirket belgesi)
3. `.pfx` dosyasını indir
3. Base64 encode et: `certutil -encode certificate.pfx certificate.b64`
4. GitHub Secrets'a `CSC_LINK` ve `CSC_KEY_PASSWORD` olarak ekle

## electron-builder.yml Konfigürasyonu

```yaml
win:
  certificateFile: ${{ env.CSC_LINK }}
  certificatePassword: ${{ env.CSC_KEY_PASSWORD }}
  rfc3161TimeStampServer: http://timestamp.digicert.com
```

**Not:** `certificateFile` environment variable olarak verilir (dosya yolu değil). CI/CD'de base64 decode edilip geçici dosyaya yazılır.

## Doğrulama

### Yerel doğrulama:
```powershell
# Authenticode imzası kontrolü
Get-AuthenticodeSignature .\CodePartner-Setup-1.0.10.exe | Format-List

# cosign imzası kontrolü
cosign verify-blob --signature installer.sig CodePartner-Setup-1.0.10.exe
```

### CI/CD'de doğrulama:
```yaml
- name: Verify signature
  run: |
    Get-AuthenticodeSignature release/*.exe | Where-Object { $_.Status -eq 'Valid' }
    cosign verify-blob --signature release/*.exe.sig release/*.exe
```

## SmartScreen Reputation

Yeni sertifika/imza ile **ilk sürümlerde** yine uyarı gelebilir. Çözüm:
1. **EV (Extended Validation) sertifikası** al - anında güvenilir
2. **Zamanla reputation kazan** - indirme sayısı arttıkça uyarı kalkar
3. **Microsoft Store'a yükle** - otomatik güvenilir

## Özet: Hangi Yöntem?

| Durum | Öneri |
|-------|-------|
| Tamamen açık kaynak, bütçe yok | **Sigstore/cosign (keyless)** |
| Açık kaynak, biraz bütçe var | **SignPath.io (ücretsiz EV)** |
| Ticari/kurumsal dağıtım | **Authenticode (SSL.com/Sectigo)** |
| Microsoft Store'a koymak istiyorsun | **EV sertifikası zorunlu** |

## CodePartner İçin Mevcut Durum

- ✅ GitHub Actions workflow hazır (`.github/workflows/release.yml`)
- ✅ `electron-builder.yml` imzalama konfigürasyonu eklendi
- ✅ `publish` konfigürasyonu `codepartner-releases` deposuna ayarlandı
- ⏳ Sertifika/Secret'lar eklenmeli (CI/CD'de)
- ⏳ İlk imzalı sürüm yayınlanmalı

## Sonraki Adımlar

1. **SignPath.io**'da ücretsiz EV sertifikası talep et
2. GitHub Secrets'a `CSC_LINK` ve `CSC_KEY_PASSWORD` ekle
3. `v1.0.11` tag'i pushla → otomatik imzalı build
4. İmzalı installer'ı test et: `Get-AuthenticodeSignature`
5. Kullanıcılara dağıt - SmartScreen uyarısı kalkmalı