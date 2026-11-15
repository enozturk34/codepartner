# CodePartner — Ürün Gereksinimleri (PRD)

## 1. Ürün özeti
CodePartner, Windows 11 x64 üzerinde çalışan, yerel ve bulut LLM'lerle çalışabilen, gerçek dosya/terminal/Git/tarayıcı/masaüstü işlemleri yapabilen otonom bir AI kodlama ajanıdır. Arayüz dili Türkçedir.

## 2. Hedef kullanıcı
- Kendi bilgisayarında yerel model (Gemma 4 / Ollama / LM Studio) ile gizlilik odaklı çalışmak isteyen geliştiriciler.
- Gerektiğinde OpenRouter veya OpenAI uyumlu bulut modellere geçmek isteyen kullanıcılar.

## 3. Temel kullanıcı hikâyeleri
| # | Hikâye | Aşama |
|---|--------|-------|
| U1 | Proje klasörü seçer, CodePartner projeyi hatırlar. | 1 |
| U2 | Sohbet başlatır, oturumlar uygulama yeniden açıldığında korunur. | 1 |
| U3 | Alt panelde gerçek PowerShell/CMD terminali açar. | 1 |
| U4 | Yerel Ollama / LM Studio modellerini listeler, seçer, streaming yanıt alır. | 2 |
| U5 | Ajandan dosya okuma/oluşturma/düzenleme ister; değişiklik diff olarak gösterilir. | 3 |
| U6 | Ajan terminal komutu çalıştırır, hatayı analiz eder, yeniden dener. | 3 |
| U7 | Ask / Auto / Bypass izin modlarından birini seçer. | 4 |
| U8 | Her düzenleme geri alınabilir (yedek + Git checkpoint). | 4 |
| U9 | OpenRouter anahtarı ekler (şifreli), ücretsiz/ücretli modeller arasında geçer. | 5 |
| U10 | Bilgisayar kontrolünü açar; ajan Playwright / UI Automation ile işlem yapar. | 6 |
| U11 | Alt ajanlar, proje hafızası ve MCP araçları kullanır. | 7 |
| U12 | Windows installer ile kurar. | 8 |

## 4. Fonksiyonel gereksinimler (özet)
1. Proje yönetimi: aç, sabitle, son kullanılanlar, proje başına ayar.
2. Oturum yönetimi: oluştur, yeniden adlandır, sil, mesaj geçmişi (SQLite).
3. LLM sağlayıcıları: Ollama, LM Studio, OpenRouter, özel OpenAI uyumlu — bkz. `PROVIDER_ARCHITECTURE.md`.
4. Agent Runtime: planla → araç çağır → doğrula → izin → çalıştır → değerlendir döngüsü; iptal, duraklat/sürdür, adım limiti, timeout.
5. Araçlar: dosya, terminal, Git, tarayıcı, masaüstü — bkz. `TOOL_REGISTRY.md`.
6. İzin motoru: Ask/Auto/Bypass + sabit yasaklar — bkz. `SECURITY_MODEL.md`.
7. Kalıcılık: SQLite (WAL) — bkz. `DATABASE_SCHEMA.md`.
8. Arayüz: sidebar, header, sohbet, composer, sağ panel, terminal paneli, Monaco editör, ayarlar.

## 5. Fonksiyonel olmayan gereksinimler
- **Güvenlik:** Renderer'da Node erişimi yok; contextIsolation + sandbox; her IPC çağrısı Zod + gönderen doğrulaması; araç çalıştırma kararı backend'de.
- **Gizlilik:** Yerel model aktifken izinsiz buluta geçiş yok; `.env`/anahtar dosyaları varsayılan olarak modele gitmez; API anahtarları `safeStorage` ile şifreli.
- **Dürüstlük:** Uygulanmamış özellik aktif gibi gösterilmez; mock veri gerçekmiş gibi sunulmaz.
- **Performans:** Soğuk açılış < 3 sn; büyük projelerde akıllı bağlam seçimi (tüm proje gönderilmez).
- **Dayanıklılık:** SQLite WAL + transaction; bozuk DB tespitinde yedekten kurtarma.

## 6. Kapsam dışı (ilk sürüm)
- macOS/Linux paketleri.
- Paralel alt ajanların aynı dosyayı eşzamanlı düzenlemesi.
- Kullanıcının kişisel tarayıcı profiline varsayılan erişim.

## 7. Kabul testleri
Talimattaki 15 kabul testi `DEVELOPMENT_ROADMAP.md` içinde aşamalara eşlenmiştir. Bir aşama, ilgili testler gerçekten çalıştırılmadan "tamamlandı" sayılmaz.
