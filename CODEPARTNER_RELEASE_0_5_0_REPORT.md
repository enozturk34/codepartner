# CodePartner — Sürüm 0.5.0 Raporu

Tarih: 2026-11-16 · Dal: `main` · Önceki sürüm: 0.4.0 (Aşama 10.5.1)

İşaretler: **PASS (gerçek)** gerçek ortamla · **PASS (mock)** sahte sunucu/betiklenmiş modelle · **NOT TESTED**.

## 1. Kapsam
0.4.0'dan sonra yapılanlar:
- Aşama 10.6: Manual / Intelligent / Free çalışma modları
- Aşama 10.7: GPU kaynak yöneticisi ve model zamanlayıcı
- 10.7'den sonra kullanıcı isteğiyle eklenen özellikler (aşağıdaki tablo)

| Özellik | Commit |
|---|---|
| Yönlendirici: OpenRouter hesap politikası engelini tanır, engellenen modeli atlar, bütçe içi yedeğe geçer | `56e0429` |
| Gerçek testler OpenRouter anahtarını uygulamanın şifreli deposundan okur; çalışmayan yerel servis hata gibi gösterilmez | `d00838f` |
| Sohbet içi animasyonlu plan kartı, "Çalıştırılıyor … 12sn" satırı, ajanın seçenekli soru kartı (`ask_user`) | `876fee5` |
| Model seçicide Claude Code (CLI sohbet modeli; Manual'da çalışır, Free'de başlatılmaz) | `81ba818` |
| Yeni sohbet önce klasör sorar; Gezgin'de "CodePartner ile aç" (HKCU, Ayarlar → Genel) | `96305a8` |
| Geliştirmede görev çubuğunda CodePartner simgesi | `55b4aaf` |
| Proje `.mcp.json` sunucuları (onaylı, araçlar proje kapsamlı) ve sohbette `/mcp` penceresi | `4026c9d` |
| Masaüstü bildirimleri; Skills (`use_skill`); özel komutlar ve `/` menüsü; canlı komut çıktısı; `CLAUDE.md` | `b777425` |
| Bölümlere ayrılmış model seçici (Claude sürüm adları canlı katalogdan); anlaşılır OpenRouter gizlilik hatası; kenar çubuğunda "Tümü" ve oturum durumları | `330fe81` |

## 2. Testler
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 36 dosya, **446/446** |
| E2E, kaynaktan (`npm run isolated -- npm run test:e2e`) | PASS: **52/52** |
| Gerçek GPU testleri (10.7: gemma4:12b, Z-Image) | PASS (gerçek): 7/7 (`CODEPARTNER_PHASE_10_7_REPORT.md`) |
| Gerçek OpenRouter yönlendirici (R1–R5a) | R1, R2, R3a, R3b, R5a PASS (gerçek). R4 NOT TESTED. R5 FAIL: seçilen bulut modeli sağlayıcıda zaman aşımına uğradı (ücret $0) |
| Gerçek Free Mode (F1–F4) | PASS (gerçek). F5 (ücretsiz OpenRouter sohbeti) NOT TESTED: hesabın gizlilik ayarı ücretsiz modelleri engelliyor |

### E2E'de gerçek ortamla çalışmayan adımlar
- **ComfyUI görsel/video adımları:** Ortam testte kapatıldı, adım "ortam yok — atlandı" olarak geçti. Gerçek ComfyUI, 10.7 GPU testinde doğrulandı.
- **Masaüstü bildirimleri:** Testlerde kapalı (`CODEPARTNER_DISABLE_NOTIFICATIONS`). Görünmeyen masaüstündeki test uygulaması kullanıcının gerçek ekranına bildirim düşürmesin diye. Bildirim mantığı birim testinde doğrulandı; gerçek Windows bildiriminin görünümü **NOT TESTED**.
- **Claude Code ile gerçek görev:** Sahte CLI ile doğrulandı (`--model`, Manual, Free). Kullanıcının aboneliğiyle gerçek görev **NOT TESTED**; abonelik modu ve onaylar henüz kullanıcı tarafından açılmadı.
- **unreal-mcp:** Gerçek MCP sunucusu (test fikstürü) ile onay, bağlantı ve yeniden bağlanma PASS. Kullanıcının `unreal-mcp` sunucusu **NOT TESTED**.

## 3. Windows sürümü 0.5.0
| Özellik | Değer |
|---|---|
| Dosya | `release/CodePartner-Setup-0.5.0.exe` (git dışı) |
| Boyut | 128 231 162 bayt (≈122 MiB) |
| SHA-256 | `44C6EADD6F38DD8D53F847E638D37C716E039E3353AF5FE4EAB921ADCFF4C915` |
| Kod imzası | **Yok** (`Get-AuthenticodeSignature` → `NotSigned`); SmartScreen uyarısı beklenir |
| Otomatik güncelleme | **Yok.** Güncelleme, yeni kurulum dosyasının üzerine kurulmasıyla yapılır |
| Kaldırıcı eklentisi | `build/installer.nsh`: kaldırmada "CodePartner ile aç" kaydı silinir, sürüm yükseltmede (`isUpdated`) korunur |

**Kurulum testleri** (görünmeyen masaüstünde):

| Test | Sonuç | Ayrıntı |
|---|---|---|
| Temiz kurulum | **PASS** | `/S /D=<geçici klasör>` → çıkış 0, 9 sn. Kaldırma kaydı: `DisplayName` = "CodePartner 0.5.0", `DisplayVersion` = 0.5.0. İlk denetimde betik değeri yanlış sorguladı (`reg query /f CodePartner` yalnızca "CodePartner" içeren değerleri döndürür; 0.4.0'daki notun aynısı). Alt anahtar okunarak doğru sorguyla tekrarlandı |
| Kurulu exe ile tam E2E | **PASS: 52/52** | Kurulu `CodePartner.exe` ile tüm adımlar. Dahil olanlar: "CodePartner ile aç" (açılışta ve uygulama açıkken ikinci başlatma), MCP onayı, `/` menüsü, Skills, model seçici, kenar çubuğu "Tümü" |
| Aynı sürüm üzerine kurulum | **PASS** | Sağ tık menüsü korunur (`isUpdated`) |
| Kaldırma | **PASS** | Sağ tık menüsü kaydı, exe ve kaldırma kaydı silinir; kullanıcı verisi kalır |
| 0.4.0 → 0.5.0 yükseltme (`upgrade.e2e.mts`) | **PASS: 9/9** | Şema 12 → 13 migration. Korunanlar: ayarlar, DPAPI şifreli anahtar, proje, oturum, sohbet geçmişi, hafıza |

**Kullanıcının kaydı:** Testlerden önce kullanıcı "CodePartner ile aç" menüsünü açmıştı (geliştirme sürümüne bağlı). Kaldırıcı bu kaydı sildiği için, kullanıcının onayıyla kayıt test öncesinde `reg export` ile yedeklendi. Testten sonra `reg import` ile birebir geri yüklendi; komut satırı karşılaştırmasıyla doğrulandı (iki kez: tam test ve sürüm kaydı denetimi). Bilgisayarda önceden kurulu bir CodePartner yoktu.

## 4. Bilinen sınırlamalar
- Kurulum dosyası imzasız; otomatik güncelleme yok.
- Geliştirme sürümünde (`npm start`) Windows bildirimleri görünmeyebilir: uygulama kimliğine bağlı bir Başlat menüsü kısayolu yok. Kurulu sürümde kısayol kimliği eşleşir.
- Gezgin menüsü bir kuruluma bağlıdır. Uygulama taşınırsa ya da geliştirme sürümünden kurulu sürüme geçilirse Ayarlar'da "başka kurulumu gösteriyor" uyarısı çıkar; anahtar kapatılıp açılarak yeniden bağlanır.
- Claude sürüm adları OpenRouter kataloğundan okunur; katalog alınamazsa aileler "(en güncel)" olarak gösterilir. Seçim CLI takma adıyla yapılır, bu yüzden her zaman en yeni sürüm çalışır.
- OpenRouter ücretsiz modelleri, kullanıcının hesap gizlilik ayarı nedeniyle çalışmaz. Değiştirmek kullanıcının kararıdır: openrouter.ai/settings/privacy.
