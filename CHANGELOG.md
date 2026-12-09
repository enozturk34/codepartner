# Değişiklik günlüğü

Ayrıntılı aşama ve sürüm raporları git geçmişindedir (1.0.2 öncesi `CODEPARTNER_*.md` dosyaları).

## 2.1.3

Tarih: 2026-12-09 · Önceki sürüm: 2.1.2 · Kurulum dosyası: `CodePartner-Setup-2.1.3.exe` · Veritabanı şeması: 15 (değişmedi)

- WSL ortam değişkenleri çalışma anında aktarılır; terminal ve sağlayıcı ince ayarları.
- İlerleme kapısı ve günlük kota düzeltmeleri; plan kartı durdurulan görevde dönen simge göstermez.
- Döngü algılayıcısı, sayısı değişen aynı komutları (ör. `tail -n +74`, `+76`) da yakalar.

## 2.1.2

Tarih: 2026-12-07 · Önceki sürüm: 2.1.1 · Kurulum dosyası: `CodePartner-Setup-2.1.2.exe` · Veritabanı şeması: 15 (değişmedi)

Yerel modellerde (Qwen4-35B-A3B, 32K pencere) uzun görevlerin kesilmeden, döngüye girmeden ve dosya bozmadan bitmesi.

### Yerel modeller ve uzun görevler
- **Qwen4-35B-A3B:** MoE modellerde otomatik 32K bağlam; gerçek istem token'ına göre bağlam bütçesi.
- **Az önce okunan dosya görünür kalır:** Bağlam dolunca önce eski adımlar sadeleştirilir ve özetlenir, en yeni araç çıktıları en son kırpılır. Eskiden tüm çıktılar (yeni okunan dosya dahil) kısaltılıyor, model okuduğunu göremeyip aynı dosyaları saatlerce tekrar okuyordu.
- **Dosya bozulmasına karşı koruma:** Kırpılmış içerik açıkça işaretlenir. Kırpma notu, `read_file` satır numarası ya da komut çıktısı notu içeren içerik dosyaya yazılmaz. Büyük bir dosyanın yarısından kısa içerikle üzerine yazılması, açık onay (`confirm_shrink`) olmadan reddedilir.
- **İlerleme kapısı:** Ajan aynı dosyaları/komutları yazmadan tekrar tekrar çalıştırırsa önce uyarılır, sürerse görev açık bir mesajla durur.
- **Takılmalara dayanıklılık:** Yerel sunucu istemi geç işlerse (ör. GPU bir oyunla paylaşılıyorsa) istek 5 dakikada kopmaz; akış donar ya da bağlantı koparsa adım yeniden denenir. Boş yanıt, pencere sonunda kesilme ve düşünme döngüsünde görev durmaz, adım ayarlanarak yeniden denenir.
- **Uzun çıktılar** satır sınırında kesilir ve modele hangi satırdan devam edeceği söylenir.

### Sohbet
- **Bağlam göstergesi** son isteğin gerçek istem token'ını ve gerçek pencereyi gösterir (ör. ~18K / 32K); oturum toplamı artık sonsuza kadar büyümez.
- **/compact** tek uzun turda da çalışır (görev metni özete aynen eklenir); önceki özet yeni özete dahil edilir.
- **/clear** (ya da /temizle): aynı modelle bağlamı boş yeni sohbet; eski sohbet kenar çubuğunda kalır.
- Görev sırasında yazılan mesajlar bağlam kırpmasında kaybolmaz; otomatik notlar kullanıcı mesajı gibi gösterilmez.
- Durdurulan ya da biten görevde plan kartındaki yarım adım dönen simgeyle gösterilmez.

## 2.1.1

Tarih: 2026-12-06 · Önceki sürüm: 2.1.0 · Kurulum dosyası: `CodePartner-Setup-2.1.1.exe` · Veritabanı şeması: 14 (değişmedi)

### Yerel modeller
- **Eski konuşmayı ve kalan işleri hatırlama:** Ollama modelleri istekte pencere belirtilmediği için 4096 token ile çalışıyor, uzun sohbet sessizce baştan kesiliyordu; model "devam et" denince ne yapacağını bilemiyordu. Artık pencere açıkça istenir: 12 GB ve üzeri ekran kartında 32K, daha küçükte 16K (Ayarlar → Yerel yapay zekâ → Bağlam penceresi). Sığmayan eski kısım, tamamlanan ve kalan işleri koruyan bir özete dönüştürülür.
- **Daha az ekran kartı yükü:** Yerel modele yalnızca gereken araçlar gönderilir (dosya, terminal, git, ajan, MCP); tarayıcı, masaüstü ve görsel/ses araçları istek bunları gerektiriyorsa ya da oturumda kullanıldıysa eklenir.
- **Önerilen modeller:** Ayarlar'da donanıma uygunluğu gösterilen önerilen yerel modeller listesi; tek tıkla indirme.

### Creative Studio
- **Z-Image Turbo tek tıkla kurulum:** Karttaki "Kur" düğmesi onay sonrası ComfyUI ve modelleri indirir, ilerlemeyi gösterir ve bitince görsel üretimini açar. "Denetle" eksik bileşenleri kırmızı hata yerine kartta listeler; aynı bildirim iki kez gösterilmez.

### Kullanım ve limitler
- **OpenRouter hesap bakiyesi:** Kullanım ekranında hesabın toplam kalan kredisi gösterilir (anahtar limitinden ayrı).
- **Anlaşılır limit uyarıları:** Ücretsiz modellerin günlük kotası dolunca sıfırlanma saati; API anahtarı harcama limiti (403) ve yetersiz bakiye (402) için ne yapılacağını söyleyen uyarı (ham hata yerine).

### Ajan ve arayüz
- **Büyük dosyalar parça parça yazılır:** Çıktı sınırında kesilen dosya yazımı çalıştırılmaz; model `append_file` ile dosyayı bölümler halinde yazmaya yönlendirilir. Ücretsiz bulut modellerinde modelin kendi çıktı sınırı kullanılır.
- **Yazma kutusu:** Ajan çalışırken düzen değişmez; dar pencerede düğmeler ezilmez. Model seçicide son kullanılan 10 OpenRouter modeli.

## 2.1.0

Tarih: 2026-12-06 · Önceki sürüm: 2.0.0 (yayından kaldırıldı; düzeltmeleri bu sürümdedir) · Kurulum dosyası: `CodePartner-Setup-2.1.0.exe` · Veritabanı şeması: 14 (kullanım kaydına gerçek sağlayıcı sütunu; otomatik geçiş)

Kararlı sürüm: OpenRouter'da önbellek (prompt caching) ve daha az token harcama.

### Önbellek ve maliyet
- **Turlar arası önbellek:** Aynı sohbette yeni mesaj yazıldığında önbellek boşa gidiyordu (istemin başı değişiyordu). Artık istemin başı sabit kalır; gerçek API ölçümünde Claude Haiku 5.5'te ikinci mesajın isteği %97 önbellekten okundu ve ~%87 daha ucuza geldi.
- **Aynı sağlayıcıda kalma:** OpenRouter'a her sohbet için sabit bir oturum kimliği gönderilir; istekler önbelleğin bulunduğu sağlayıcıya gider.
- **Daha az token:** Değişmemiş bir dosya kısa süre içinde tekrar okunursa içerik yeniden gönderilmez; terminaldeki ilerleme çubukları ve tekrarlanan satırlar kısaltılır; git farkı için önce özet alınabilir. Bağlam sıkıştırma özeti kararları, açık görevleri, dosya değişikliklerini ve test sonuçlarını korur.
- **Ücretli modele kendiliğinden geçiş yok:** Bir model hata verince ücretsizden ücretliye ya da daha pahalı modele geçmeden önce izin istenir.

### Görünürlük
- **Ajanlar ekranında Cache sütunu:** Önbellek isabet oranı; üzerine gelince önbellekten okunan ve normal giriş tokenı, istek sayısı, isteği karşılayan gerçek sağlayıcı (değiştiyse belirtilir), önbellek tasarrufu ve gerçekleşen maliyet. Fiyatı bilinmeyen tasarruf "bilinmiyor" olarak gösterilir, tahmin edilmez.
- **Katalogda önbellek rozeti:** Fiyatın altında sağlayıcının bildirdiği önbellek indirimi (ör. −%90) ve model bu bilgisayarda kullanıldıysa ölçülen önbellek oranı. Model açıklamasında sağlayıcı bazlı okuma/yazma fiyatları ve geçmiş görevlerin gerçek maliyeti.
- **Model seçicide gerçek maliyet:** Kullanılmış modellerde bu bilgisayardaki görevlerin ortalama gerçek maliyeti görünür. Menü genişletildi; model adları artık kesilmiyor.

### 2.0.0'dan gelen düzeltmeler
- WSL'de resmi Claude CLI önceliği; CLI modeli desteklemezse takma adla tekrar.
- Açılışta yanıp sönen konsol pencereleri giderildi.
- Claude'a en yeni tam model adı verilir (ör. Sonnet 5.5).
- Katalog fiyat filtresi düzeltildi; model seçicide giriş / çıkış fiyatı birlikte.
- Açıklama çevirisi başarısız olunca hata yazılmaz.

## 2.0.0

Tarih: 2026-12-06 · Önceki sürüm: 1.0.13 (1.0.14 yayından kaldırıldı; değişiklikleri bu sürümdedir) · Kurulum dosyası: `CodePartner-Setup-2.0.0.exe` · Veritabanı şeması değişmedi (13)

İlk kararlı sürüm.

### Düzeltmeler
- **WSL'de eski Claude CLI:** WSL'de birden fazla Claude Code kuruluysa (ör. eski npm kurulumu ve resmi kurulum) eskisi seçilebiliyordu ve yeni modeller "bu sürüm bu modeli desteklemiyor" hatası veriyordu. Artık resmi kurulum (`~/.local/bin`) önceliklidir; CLI modeli desteklemezse istek takma adla tekrarlanır.
- **Açılışta yanıp sönen terminaller:** Uygulama açılırken Ollama sunucusunu başlattığında 15-20 konsol penceresi açılıp kapanıyordu. Sunucu artık gizli bir konsolla başlatılır, alt süreçleri pencere açmaz.
- **Claude'un en yeni sürümü:** Claude'a "sonnet", "haiku" gibi takma adlar yerine en yeni tam model adı verilir (ör. Sonnet 5.5). Önceden bazı CLI sürümleri ve hesaplarda eski modeller (Sonnet 5, Opus 5, Haiku 4.5) çalışıyordu. Hesap yeni modeli kabul etmezse istek bir kez takma adla tekrarlanır.
- **Model kataloğunda fiyat filtresi:** "≤ $1 çıkış" gibi filtreler pahalı modelleri de gösteriyordu; artık doğru çalışır. Değişken fiyatlı modeller yalnızca "Tüm fiyatlar"da görünür.
- **Model seçicide fiyat:** Yalnızca giriş fiyatı etiketsiz gösteriliyordu; artık giriş / çıkış fiyatı birlikte görünür (1M token başına).
- **Açıklama çevirisi:** Çeviri başarısız olunca (ör. hız sınırı) hata metni yazılmaz; İngilizce açıklama görünmeye devam eder.

## 1.0.13

Tarih: 2026-12-06 · Önceki sürüm: 1.0.12 · Kurulum dosyası: `CodePartner-Setup-1.0.13.exe` · Veritabanı şeması değişmedi (13)

### Intelligent mod: akıllı model seçimi
- **Seçilen model üst sınır:** Basit işler daha küçük ve ucuz bir modelle, zor işler seçilen modelle yapılır. Claude'da Haiku/Sonnet/Opus; diğer modellerde (ör. GLM, yerel modeller) aynı sağlayıcının daha küçük modelleri kullanılır. Yerelden buluta, ücretsizden ücretliye ya da daha pahalı modele geçilmez.
- **Tasarım işleri güçlü modelle:** Site, arayüz, tema, renk, yazı tipi, düzen gibi işler ve tasarım sohbetindeki kısa istekler ("daha koyu yap") seçilen modele gider. Hata ayıklama en az orta seviye; mimari, performans, güvenlik gibi zor işler seçilen modelle yapılır. "Devam et" önceki modelin altına inmez; "hâlâ olmadı" bir üst modele çıkar.
- **Belirsiz işlerde sınıflandırma:** Kelime ipuçları yetmezse işin türü ve zorluğu kısa bir çağrıyla belirlenir (Claude'da Haiku, diğer modellerde aynı sağlayıcının en küçük modeli). Orkestra planında her alt görevin türünü ve zorluğunu planlayıcı yazar.
- **Başarısızlıkta otomatik yükseltme:** Küçük modelle yapılan iş hata verir, adım sınırına takılır ya da "yapamadım" derse iş bir üst modelle bir kez daha denenir (doğrudan işte ve orkestra alt görevlerinde). Sağlayıcı/kota hataları bu yola girmez.
- **Geri bildirimden öğrenme:** Küçük modelin yanıtından sonra "beğenmedim" ya da "hâlâ olmadı" denirse ya da iş yükseltilirse, o projede o iş türü için en düşük model bir üst seviyeye çıkar.
- **Görünürlük:** Yanıtın altında kullanılan model ve seçilme nedeni görünür; küçük model kullanıldıysa "<seçilen model> ile tekrar dene" düğmesi çıkar.
- **Ayarlar → Uzman model seçimi → Intelligent modda model seçimi:** Sınıflandırma ve öğrenme anahtarları, iş türüne göre en düşük model (ör. Tasarım: en az Opus), öğrenilenler listesi ve "Unut / Tümünü unut".
- **Model seviyeleri:** Fiyatı olmayan ücretsiz ve yerel modellerin seviyesi bilinen model adlarından da çıkarılır (ör. `glm-4.5-air:free` standart, `deepseek-r1:free` güçlü).

### Skill'ler
- **Claude da skill kullanır:** Skill listesi Claude'a da verilir (göreve uygun olanlar önce). Site, arayüz veya tema işinde uygun bir tasarım skill'i varsa ajan işe başlamadan önce onu yükler.

### Düzeltmeler
- **Görünmeyen onay:** Claude uzun çalıştıktan sonra "onay bekliyor" deyip onay kartı göstermiyordu; bekleyen onay ve soru kartları artık sohbette görünür.
- **Tarayıcı uyarı çubuğu:** Tarayıcı kontrolünde Chrome/Edge'in "desteklenmeyen komut satırı işareti" uyarısı artık çıkmaz; otomasyon işareti sayfa betiğiyle gizlenir.

## 1.0.12

Tarih: 2026-12-05 · Önceki sürüm: 1.0.11 · Kurulum dosyası: `CodePartner-Setup-1.0.12.exe` · Veritabanı şeması değişmedi (13)

### MCP: tarayıcıyla giriş (OAuth)
- **Bağla / Yetkilendir:** Giriş isteyen uzak MCP sunucularında artık tarayıcı açılır, giriş yapılınca sunucu bağlanır. Token'lar şifreli saklanır, sonraki açılışlarda sessizce bağlanır.
- **Açılışta tarayıcı açılmaz:** Uygulama açılırken giriş gereken sunucular "Giriş gerekli" durumunda bekler; tarayıcı yalnızca kullanıcı Bağla/Yetkilendir dediğinde açılır.
- **Anlaşılır hatalar:** Otomatik kaydı desteklemeyen ya da yalnızca onaylı uygulamalara izin veren sunucularda (ör. Meta Ads) teknik İngilizce hata yerine erişim anahtarıyla bağlanma yolu gösterilir.
- **Sunucu silme:** MCP penceresinde her sunucunun yanında sil düğmesi var. Proje sunucuları `.mcp.json` dosyasından da çıkarılır; kalan sunucuların onayı düşmez. Kayıtlı giriş bilgisi silinir.

### Tarayıcı kontrolü
- **Claude ile de çalışır:** Claude Code seçiliyken de ajan tarayıcı araçlarını kullanabilir ve ekran görüntülerini görür.
- **Yeni araçlar:** Kaydırma, tuş basma, üzerine gelme ve sekme yönetimi (listele/aç/geç/kapat). Tıklama ve yazmadan sonra adres, başlık ve yeni açılan sekme bildirilir; site yeni sekme açarsa ajan ona geçer.
- **Giriş:** Tarayıcı artık "--no-sandbox" uyarısı göstermez ve kendini otomasyon tarayıcısı olarak tanıtmaz (Google gibi sitelerin girişi reddetmesini önler). Oturumlar kalıcıdır; ajan girişi "açtığım pencerede bir kez" diye ister.
- **Kapalıyken yönlendirme:** Tarayıcı kontrolü kapalıyken tarayıcı işi istenirse ajan, Ayarlar → Bilgisayar kontrolü → Tarayıcı'nın açılmasını söyler.

### WSL
- **Okunur hata mesajları:** wsl.exe hataları artık bozuk karakterli görünmez.
- **nvm / npm-global:** WSL komutları ve Claude Code, kullanıcının terminalindeki node/claude sürümlerini bulur (`~/.nvm`, `~/.npm-global/bin`, `~/.local/bin`).
- **Dağıtım uyumu:** Claude Code denetimi ve başlatma aynı dağıtımda yapılır. Kayıtlı dağıtım silinmişse varsayılana geçilir ve ortam seçicide uyarı gösterilir.

## 1.0.11

Tarih: 2026-12-05 · Önceki sürüm: 1.0.10

### Duraklat / Durdur
- Durdur düğmesi ayırt edilebilir (kırmızı) ve ipuçları güncellendi. Claude süreci kademeli sonlandırılır (önce nazikçe, yanıt yoksa zorla).

### Arayüz dili (Türkçe / English)
- **Ayarlar → Genel → Dil:** Arayüz dili seçilebilir; kalıcı değer `ui.language`. Varsayılan Türkçe.
- **Kapsam:** Ayarlar, sohbet, ajanlar, kullanım, kaynaklar, kurulum, hafıza paneli, Creative Studio, kenar çubuğu, başlık, diyaloglar, toast'lar ve masaüstü bildirimleri çevrildi. Sözlükler `src/shared/i18n/` altında (`tr.ts`, `en.ts`, `parts/*`); `tests/i18n.test.ts` anahtar, yer tutucu ve Türkçe harf sızıntısını denetler.
- **Ajan yanıt dili:** Dil İngilizce iken ajan, alt ajan raporu ve orchestrator özeti İngilizce yazılır (istemin sonuna eklenir, önek önbelleği bozulmaz).
- **Bilinen eksik:** Ana süreçten gelen bazı gerekçe/hata metinleri (yönlendirme gerekçeleri, kurulum bileşen açıklamaları, IPC hataları, araç sonuçları) üretildikleri dilde (Türkçe) gösterilir.

### Proje Hafızası — güvenlik ve güvenilirlik düzeltmeleri
- **Gizli veri:** Cümle içinde geçen `DB_PASSWORD=…`, `API_TOKEN: …` ve önekli anahtar adları (`db_password: …`) artık maskelenir. Önceden bu biçimler depoya giren `.codepartner/MEMORY.md` dosyasına düz metin yazılabiliyordu.
- **Yerel durum dosyaları:** Onay kuyruğu (`.codepartner/.state/proposals.json`) ve değişiklik geçmişinin gerekçe alanı da maskelenerek yazılır; görev metnindeki bir token artık geçmişe ham geçmez.
- **memory_save:** Ajanın kaydettiği bilgiler, görevle ilgisiz isteklerde ve model değiştiğinde de istemde tam bir kez yer alır (önceden bazı durumlarda hiç görünmüyordu).
- **Küçük bağlam penceresi:** 8k pencereli modellerde de en güncel devir notu (HANDOFF) bağlama girer.
- **Görev bitişi:** Yalnızca proje hafızasına yazan görevler artık "görev tamamlandı" kaydı oluşturmaz. Düzelen test için aynı güncelleme önerisi her görevde tekrar kuyruğa eklenmez. Daha önce düzelmiş bir test yeniden bozulursa sorun yeniden açılır.

### Proje Hafızası — güvenlik incelemesi düzeltmeleri
- **Kritik — proje dışına yazma/silme:** Depoyla gelen hazırlanmış bir `.codepartner/.state/history/index.json`, geçmiş kırpılırken proje dışındaki bir `.json` dosyasını silebiliyordu; sahte bir geçmiş kaydı da geri almada proje dışına yazabiliyordu. Dosyadan okunan kimlikler ve yollar artık doğrulanıyor.
- **Geri alma:** Yalnızca proje hafızası belgelerine yazabilir (`.git/hooks`, kaynak kod vb. reddedilir) ve her zaman onay ister. Onay diyaloğundaki fark, geçmiş kaydının kendisinden üretilir.
- **Bağlantılar:** `.codepartner`, `.codepartner/.state` veya bir hafıza belgesi sembolik bağlantı/junction ise yazım ve okuma reddedilir (proje dışına ya da `AGENTS.md`'ye yönlendirme engellenir).
- **Donma (ReDoS):** Gizli veri filtresi, talimat temizleyici, yönetilen blok ayrıştırıcı ve dosya yolu çıkarımı, büyük ve kötü niyetli dosyalarda artık doğrusal sürede çalışır.
- **Şifreler:** `şifresi: …`, `parolam X9!…`, `password is …`, `DB_PASS=…`, `$` ile başlayan değerler ve kısa değerler de maskelenir. Kayıt konusu alanı da maskelenir. Görev metni kısaltılmadan önce maskelenir.
- **Onay kuyruğu:** Bekleyen önerilerin riski ve önizlemesi diskteki güncel duruma göre yeniden hesaplanır (dosyada saklanan "düşük risk" bilgisine güvenilmez). En fazla 100 açık öneri tutulur.
- **Kullanıcı kuralları:** Ajanın dosya araçlarıyla `AGENTS.md`, `CODEPARTNER.md`, `CLAUDE.md`, `GEMINI.md`, Copilot/Cursor/Windsurf/Cline kuralları ve `.codepartner/*.md` üzerinde yapacağı değişiklikler, açık bir izin kuralı yoksa her modda (İzinleri atla dahil) onay ister. `.codepartner/.state` hiçbir modda değiştirilemez.
- **Model değişince bağlam:** `memory_save` kayıtları Claude Code yolunda da verilir. Araçlar kapalı sohbette ve Orchestrator'ın planlama/sentez çağrılarında da proje talimatları ve hafızası kullanılır. Bu kayıtlar maskelenip temizlenmiş olarak ve "güvenilmeyen veri" etiketiyle isteme girer.
- **Diğer:** Unicode "tag" karakterleri (gizli metin kaçakçılığı) temizlenir. Tarama özetindeki klasör adları ve çelişki mesajları temizlenir. Büyük dosyalar okunmadan önce boyutları denetlenir.

## 1.0.10

Tarih: 2026-12-05 · Önceki sürüm: 1.0.9

- Sohbette Claude modelleri için efor seçici eklendi (Claude Agent ve OpenRouter üzerindeki Claude modelleri).
- Ayarlara "Yama notları" bölümü eklendi; sürümle gelen yenilikler burada listelenir.
- Ayar menüleri kullanım sıklığına göre yeniden sıralandı; "Geliştirici" bölümü kaldırıldı, bilgisi bu sayfaya taşındı.
- Uzman model seçimi sayfasından "Ağırlıklar" ve "Model Yetenek Kaydı" bölümleri kaldırıldı (seçim motoru arka planda aynı şekilde çalışır).

## 1.0.9

Tarih: 2026-11-30 · Önceki sürüm: 1.0.8 · Kurulum dosyası: `CodePartner-Setup-1.0.9.exe` · Veritabanı şeması değişmedi (13)

### Klasör seçmeden sohbet
- "Yeni sohbet" menüsünde ve karşılama ekranında **Klasörsüz sohbet**: proje klasörü seçmeden sohbet başlar. Ajanın oluşturduğu dosyalar Belgeler › CodePartner Sohbetleri klasörüne kaydedilir; araçlar ve izin kuralları aynen geçerlidir.
- Açık proje yokken yeni sohbet istemek artık uyarı vermez, genel klasörde sohbet açar.

### Sürüm bilgisi
- Kenar çubuğunun altında ve karşılama ekranında CodePartner sürümü görünür (tıklayınca Ayarlar → Güncellemeler).

### "Takıldı mı, çalışıyor mu?" belirsizliği giderildi
- **Claude Code:** Claude'un yazdığı metin canlı akar (araçlar arasındaki ara açıklamalar dahil); o anki iş etkinlik satırında görünür ("Claude yazıyor…", "Araç: read_file"); Anthropic API geçici hatalarında "yeniden deneniyor (deneme N)" yazar; 30 sn'den uzun sessizlikte süre gösterilir.
- **Claude Code bekçisi:** CLI 10 dakika hiç yanıt vermezse (araç çalışmıyor ya da onay beklenmiyorken) süreç durdurulur ve "takıldığı için durduruldu" diye açık bir hata verilir. Sınır Ayarlar → Claude → "Yanıtsız kalma sınırı".
- **Diğer modeller (Ollama, LM Studio, OpenRouter, özel):** ilk veriye kadar ne beklendiği ("Model ekran kartına yükleniyor", "İstem işleniyor", akışsız yanıt), 15 sn'den uzun beklemede süre ve zaman aşımı sınırı; akış sırasında 20 sn'den uzun sessizlikte "Model … sn'dir veri göndermiyor (sınır 3 dk)".

## 1.0.8

Tarih: 2026-11-26 · Önceki sürüm: 1.0.7 · Kurulum dosyası: `CodePartner-Setup-1.0.8.exe` · Veritabanı şeması değişmedi (13)

### Uygulama içi güncelleme (yeni)
- **Ayarlar → Güncellemeler**: "Güncellemeleri denetle" yeni sürümü bulur, sürüm notlarını gösterir; "İndir" ilerleme çubuğuyla indirir (yalnızca değişen kısımlar), "Yeniden başlat ve kur" kurar ve uygulamayı yeniden açar. Ayarlar, sohbetler ve anahtarlar korunur.
- Açılışta ve 6 saatte bir sessiz denetim (kapatılabilir); yeni sürüm varsa bildirim ve kenar çubuğunda gösterge. Kullanıcı istemeden indirme yapılmaz.
- Güncellemeler herkese açık yayın deposundan gelir (kaynak kod gizli kalır); indirilen dosya SHA-512 ile doğrulanır.
- Not: 1.0.7 ve öncesinde güncelleyici olmadığından 1.0.8 bir kez elle kurulmalıdır; sonraki sürümler uygulama içinden gelir.

### Claude Code kurulumu Ayarlar'dan
- Ayarlar → Claude: Claude Code kurulu değilse **"Claude Code'u kur"** düğmesi (ilerleme ve hata nedeniyle); kurulum bitince durum kendiliğinden yenilenir ve giriş düğmesi etkinleşir. Sönük giriş düğmesi nedenini söyler.

## 1.0.7

Tarih: 2026-11-17 · Önceki sürüm: 1.0.6 · Kurulum dosyası: `CodePartner-Setup-1.0.7.exe` · Veritabanı şeması değişmedi (13)

### Plan onayı ve ilerleme sohbetin içinde
- Orchestrator planı artık sohbetin üstünde büyük bir panel olarak değil, isteği yazan mesajın altında sade bir kart olarak gösterilir: görev listesi, ilerleme çubuğu ve "Bu planı uygulayayım mı?" sorusuyla **Onayla / Reddet**. Model ve yönlendirme tablosu **Ayrıntılar**'da.
- Çalışan her alt ajanın altında yaptığı adımlar canlı listelenir (biten adım ✓, o an yapılan dönen simge, hata ✗); çalışan görev tek tuşla durdurulabilir.
- Etkinlik satırı yalnızca "Düşünüyor" demez: "Plan hazırlanıyor", "Alt ajanlar çalışıyor · 2/5 · Siteyi kodla", "Sonuçlar birleştiriliyor" gibi o anki aşamayı ve ana ajanın modelini/işini gösterir.
- Onay bekleyen plan her zaman görünür alana kaydırılır.

### Intelligent modda model seçimi
- Kısa bir istek ("taksi sitesi yap") artık Haiku'ya düşmez: site, arayüz, tasarım, oyun ve uygulama işleri seçilen modelle (ör. Opus 5.5, Fable) yapılır.
- "Beğenmedim, daha iyisini yap" gibi istekler seçilen modele çıkar.
- Kod işleri en az Sonnet ile; Haiku yalnızca soru, özet, arama gibi işlerde. Araştırma, test ve inceleme görevleri ucuz kademede kalır.

### Claude efor seçimi
- Ayarlar → Claude: **Efor (ana görev)** ve **Efor (alt ajanlar ve plan)** — Varsayılan / Düşük / Orta / Yüksek / Çok yüksek / En yüksek. Alt ajanların varsayılanı Orta (küçük işlerde gereksiz token harcamasını önler). CLI'a `--effort` olarak verilir; kurulu CLI desteklemiyorsa eklenmez ve uyarı gösterilir.
- Planlayıcı küçük ve orta işlerde az görev çıkarır (araştırma, test, inceleme ve düzeltme ayrı ayrı bölünmez).

### Kullanım paneli ve token dökümü
- Üstteki "Bağlam" göstergesine tıklayınca sağ panelde **Kullanım**: son model çağrısına giden bağlamın dökümü (sistem istemi, araç tanımları, MCP, hafıza, ilgili dosyalar, mesajlar, boş alan), oturumun yeni giriş / önbellekten okunan / önbelleğe yazılan / çıkış tokenları, önbellek isabeti, ücret (abonelik, yerel veya tutar); model ve ajan bazında.
- Plan kartlarında ve Ajan Merkezi'ndeki plan ayrıntısında token kullanımı "yeni · önbellek · çıkış · ücret" olarak ayrı gösterilir (önbellek okuması toplamı şişiriyordu).

## 1.0.6

Tarih: 2026-11-17 · Önceki sürüm: 1.0.5 · Kurulum dosyası: `CodePartner-Setup-1.0.6.exe` · Veritabanı şeması değişmedi (13)

### Kurulum ekranı (yeni)
- Kenar çubuğunda **Kurulum**: yerel bileşenleri (Ollama, donanıma göre seçilen Gemma modeli, FFmpeg, sesli mesaj, Claude Code, Türkçe ses, görsel üretimi) algılar, eksikleri tek tuşla indirip kurar. İlerleme, ayrıntılı günlük ve iptal var; bağımlılıklar kendiliğinden eklenir, disk yeri önceden denetlenir.
- Eksik önerilen bileşen varsa sohbetin üstünde kapatılabilir bir uyarı şeridi ve kenar çubuğunda sayı rozeti.
- İndirmeler sabit sürüm + SHA-256 ile doğrulanır; Ollama ve Claude Code dışındakiler yalnızca uygulamanın kendi klasörüne kurulur. Python gerekmez (uv ile uygulama içi Python 3.12); Türkçe ses ve görsel üretimi kurulumları da artık sistemde Python/git olmadan çalışır.

### Claude ile giriş (uygulama içinden)
- Ayarlar → Claude ve Kurulum ekranında **Claude ile giriş yap**: resmî giriş penceresi açılır, tarayıcıda izin verilince giriş kendiliğinden algılanır; komut yazmak gerekmez. **Hesap değiştir / Çıkış yap** ve Console (API faturası) girişi de buradan.

### Manual ve Intelligent mod düzeltmeleri
- Claude seçiliyken çok görevli planlarda "Bilinmeyen sağlayıcı: claude-agent" hatası düzeltildi; görevler Claude Code ile çalışır.
- Intelligent modda plan görevleri de Claude kademelerine dağıtılır (plan en fazla Sonnet; görevler işe göre Haiku / Sonnet / seçilen model). Claude görevi başarısız olursa iş kendiliğinden başka bir (ücretli) sağlayıcıya aktarılmaz.
- Görsel veya araştırma görevi başarısız olursa kod görevi durmaz; yer tutucularla devam eder.

### Güvenlik (Cloudflare security-audit yöntemiyle denetim)
- Git: depo yapılandırmasındaki komut çalıştırma yolları (fsmonitor, kancalar, harici diff, filtreler) her git çağrısında kapatıldı; git yalnızca PATH'teki tam yoldan çalıştırılır (proje klasöründeki git.exe kullanılmaz); ajan `.git/` klasörüne yazamaz.
- Yasaklı yollar ve hassas dosyalar artık tüm okuyucularda geçerli: dosya arama/listeleme, git diff, skill dosyaları, otomatik ilgili dosya seçimi, sistem istemi listesi, video girdi resimleri.
- Ajan terminal araçları yalnızca ajanın aynı projede açtığı terminallere erişir (kullanıcının terminalleri okunamaz/yazılamaz/kapatılamaz).
- Onay kartı çalışacak argümanların tamamını gösterir.
- Proje `.mcp.json` onayı ekranda gösterilen içeriğe bağlı; proje MCP sunucusu genel sunucunun araç adını ve izin kurallarını devralamaz.
- "Projede hep izin ver" komut kuralı parantez, yönlendirme, `$` veya satır sonu içeren komutlara uygulanmaz; `-` ile başlayan Claude istemi stdin'den gönderilir; model yanıtındaki uzak resimler otomatik yüklenmez; proje dışına işaret eden talimat dosyası okunmaz; uygulama başlangıçta güvenilir bir çalışma klasörüne geçer.

## 1.0.5

Tarih: 2026-11-16 · Önceki sürüm: 1.0.4 · Kurulum dosyası: `CodePartner-Setup-1.0.5.exe` · Veritabanı şeması değişmedi (13)

### Intelligent modda Claude kademesi
- Claude modeli seçiliyken Intelligent mod işi karmaşıklığına göre uygun Claude modeline verir: **basit → Haiku, orta → Sonnet, karmaşık → seçilen model** (gerekirse alt ajanlara bölünür). Plan çıkarma en fazla Sonnet ile yapılır.
- Seçilen model **üst sınırdır**; hiçbir iş daha büyük bir modele verilmez. Manual modda seçilen model aynen kullanılır.
- Ajan Merkezi'nde hangi kademenin neden seçildiği görünür (ör. "İş basit olduğu için Claude Haiku kullanıldı (seçilen Opus üst sınır)").
- Düzeltme: Intelligent modda Claude'a oturumda seçilen model yerine Claude CLI'ın varsayılan modeli veriliyordu.

## 1.0.4

Tarih: 2026-11-16 · Önceki sürüm: 1.0.3 · Kurulum dosyası: `CodePartner-Setup-1.0.4.exe` · Veritabanı şeması değişmedi (13)

### Ekler bütün modellerde
- **Claude Code resim okur:** Eklenen resimler Claude'a gerçekten gönderilir (önceden "Claude Code yolunda görseller iletilemez" uyarısı çıkıyordu). Uzun istemler (ör. büyük ekli belge) artık 30 bin karakterde kesilmez.
- **Resim okuyamayan modeller** (ör. DeepSeek V4 Pro, bazı OpenRouter modelleri): Resim bilgisayardaki yerel görsel modelle (gemma4:12b) açıklanır; resimdeki metinler dahil açıklama mesaja eklenir. Ücretsiz, veri bilgisayardan çıkmaz; açıklama bir kez üretilip saklanır. Intelligent moddaki Orchestrator da bu açıklamayı alır.
- **Büyük fotoğraflar küçültülür** (uzun kenar en fazla 2000 piksel, en fazla 1,5 MB): daha az token ve ücret, sağlayıcı boyut sınırlarına takılmaz. 15 MB üstü fotoğraflar reddedilmek yerine küçültülür.
- **Ses dosyası eki** (mp3, wav, m4a, ogg, flac, webm): Yerel Whisper ile yazıya çevrilip belge olarak eklenir.

### Kenar çubuğu düzeltmeleri
- "Tümü" görünümünde yeniden adlandırma, sabitleme, arşivleme, silme ve dallandırma hemen görünür (önceden eski hâli kalıyordu).
- Dallar kaynak sohbetin hemen altında, girintili (Bu klasör ve Tümü görünümlerinde aynı).
- Yeniden adlandırma kutudan çıkınca da kaydedilir; Esc vazgeçer.
- Başka klasörün sohbeti dallandırılınca o klasöre geçilip dal açılır.

### Diğer
- Üst çubuktaki model seçici kaldırıldı (yazma kutusunda zaten var).

## 1.0.3

Tarih: 2026-11-16 · Önceki sürüm: 1.0.2 · Kurulum dosyası: `CodePartner-Setup-1.0.3.exe` · Veritabanı şeması değişmedi (13)

### Düzeltmeler
- **"Claude merkezi model için bulut veri paylaşımı onayı verilmemiş" hatası:** Onayı verecek bir yer yoktu. Artık model seçicide Claude modelini seçip bulut onayını vermek Claude'a veri gönderme onayını da açar; Ayarlar → Claude Agent'ta görünür "Claude'a veri gönderme onayı" anahtarı var (açmak onay penceresiyle). Hata mesajı çözüm yolunu söyler. Gerçek Claude Code CLI ve abonelikle doğrulandı.
- Üst çubukta Claude Code için "Bulut: bulut" yerine "Bulut: Claude Code".
- Kullanıcıyı ayarlara yönlendiren mesajlar gerçek menü adlarıyla eşleştirildi (Agent ayarları, Video üretimi, Ses (Türkçe), Uzman model seçimi).

### Yükseltme
- 1.0.2 (veya önceki) üzerine kurun; veriler korunur. Kurulumdan sonra Claude'u kullanmak için model seçiciden Claude modelini bir kez seçip onaylayın ya da Ayarlar → Claude Agent'taki anahtarı açın.

## 1.0.2

Tarih: 2026-11-16 · Önceki sürüm: 1.0.1 · Kurulum dosyası: `CodePartner-Setup-1.0.2.exe` · Veritabanı şeması değişmedi (13)

### Yeni
- **Sohbete dosya ekleme.** Yazma kutusunda ataş, sürükle-bırak ve Ctrl+V. Resimler (PNG, JPG, WebP, GIF) görsel okuyabilen modele resim olarak gider; PDF ve Word (.docx) dosyalarının metni çıkarılıp mesaja eklenir; metin/kod dosyaları doğrudan eklenir. Desteklenmeyen ya da uzantısı değiştirilmiş dosyalar gerekçesiyle reddedilir. Seçili model görsel okuyamıyorsa kartta uyarı çıkar.
- **Sesli mesaj.** Mikrofon düğmesiyle konuşun; konuşma bilgisayardaki Whisper ile yazıya çevrilip yazma kutusuna eklenir (gözden geçirip gönderilir). Ses bilgisayardan çıkmaz, ücret yoktur, model indirilmez.
- **Mod seçicileri yazma kutusunda.** Manual / Intelligent / Free ve izin modu (Onay iste / Otomatik / İzinleri atla) gönder düğmesinin yanında; Shift+Tab ile Onay iste ↔ Otomatik.

### Düzeltmeler
- Açık sohbet yokken Claude Code modeli seçilince çıkan "defaultModel.providerId Geçersiz sağlayıcı kimliği" hatası giderildi.
- "Claude merkezi model için bulut veri paylaşımı onayı verilmemiş" hatası: model seçicide Claude'u seçip onaylamak artık bu onayı da verir; Ayarlar → Claude Agent'ta "Claude'a veri gönderme onayı" anahtarı eklendi.

### Bilinen sınırlamalar
- Sesli mesaj, bilgisayarda kurulu bir `faster-whisper` ortamı ve önbellekteki Whisper modeli gerektirir (bu bilgisayarda lemo-opuscar ortamı kullanılıyor); yoksa mikrofon düğmesi gerekçesiyle kapalı olur. Kaydı çözmek için FFmpeg gerekir.
- Claude Code (CLI) yolunda resimler modele iletilemez; belgeler iletilir.
- Taranmış (metinsiz) PDF'ler okunamaz; sayfaları resim olarak ekleyin.

---

## 1.0.1

Tarih: 2026-11-16 · Önceki sürüm: 1.0.0 · Kurulum dosyası: `CodePartner-Setup-1.0.1.exe` · Veritabanı şeması değişmedi (13)

### Yeni ve iyileştirilenler
- **Projeyi listeden kaldırma.** Proje seçicide ve hoş geldin ekranında çöp kutusu (onaylı). Diskten silinmiş klasörler "bulunamadı" olarak işaretlenir, açılmaya çalışılmaz, tıklanınca kaldırma onayı gelir. Yalnızca CodePartner kaydı ve o projenin sohbetleri silinir; diskteki dosyalara dokunulmaz. Çalışan görevi olan proje kaldırılamaz.
- **Claude kimlik doğrulaması netleşti.** Ayarlar → Claude Agent'ta "Claude modelleri şu an: aboneliğinizle / API anahtarınızla" satırı; beyan kutuları işaretlendiği anda kaydedilir; geçmeyen kontroller için adım adım yapılacaklar ("claude auth login", kopyalanabilir) ve "Abonelik modunu etkinleştir" düğmesi. "Girişi aç" düğmesinin adı "Console girişini aç" oldu (CLI'ı API anahtarı girişine geçirdiği açıkça yazıyor).
- **Model seçicide tek tık Abonelik ↔ API.** Claude Code bölümünde "Çalışma şekli: Abonelik | API". Abonelik yalnızca uygunluk kontrolleri geçtiyse seçilebilir; seçim kalıcı varsayılandır. Abonelik geçersizleşirse sessizce ücretli API'ye geçilmez.
- **Türkçe model açıklamaları.** OpenRouter kataloğunda üzerine gelinen modelin açıklaması alt bölümde Türkçe gösterilir. Çeviriyi yerel model (Ollama, tercihen Gemma) yapar: ücretsiz, veri dışarı çıkmaz; sonuçlar önbelleğe alınır.
- **Kullanım ekranı.** Kenar çubuğunda "Kullanım": Claude Code aboneliği kotası, Claude API harcaması (bugün / 7 gün / 30 gün / toplam) ve OpenRouter anahtar limitinden kalan tutar ile harcama. Anthropic kalan bakiyeyi normal API anahtarıyla vermediği için Claude Console faturalandırma bağlantısı gösterilir.
- **Bulut modellerine çıktı üst sınırı.** Bulut modellerine yanıt başına `max_tokens` gönderilir (varsayılan 16K; Ayarlar → Ajan → "Bulut modeli çıktı sınırı": 4K–64K veya Sınırsız). Modelin kendi sınırı daha küçükse o geçerlidir; yerel modellere uygulanmaz. Yanıt sınırda kesilirse sohbette uyarı görünür.

### Yükseltme
- 1.0.0 kuruluysa yeni kurulum dosyasını üzerine kurun; ayarlar, şifreli anahtarlar, projeler ve sohbetler korunur (şema değişikliği yok). Yeni ayar (`cloudMaxOutputTokens`) mevcut ayarlarla varsayılan değerinden birleştirilir.

---

## 1.0.0

Tarih: 2026-11-16 · Önceki sürüm: 0.5.0 · Platform: Windows 10/11 x64 · Kurulum dosyası: `CodePartner-Setup-1.0.0.exe` (NSIS, kullanıcı başına kurulum)

1.0.0 bir **son kalite kontrol** sürümüdür: yeni özellik eklenmedi. Mevcut sistemler baştan sona denetlendi, bulunan hatalar düzeltildi ve gerçek modeller, gerçek GPU ve gerçek kurulumla test edildi.

### Düzeltmeler
- **Uzun yanıtlar artık yarıda kesilmiyor.** Model akışında 120 saniyelik bağlantı zaman aşımı yanıtın tamamına uygulanıyordu; 2 dakikadan uzun süren her yanıt (uzun kod yazan yerel model, yavaş bulut model) "The operation was aborted due to timeout" hatasıyla kesiliyordu. Artık bağlantı süresi yalnızca yanıt başlayana kadar geçerli; yanıt sırasında 3 dakika hiç veri gelmezse "Akış koptu" hatası verilir. Gerçek Orchestrator testindeki kararsız plan onayı adımı (S10) bu düzeltmeyle geçti.
- **Yanıt vermeyen bulut model tekrar tekrar seçilmiyor.** Akıllı yönlendirme (Intelligent), zaman aşımına uğrayan bir bulut modelini 15 dakika boyunca otomatik seçmez ve bir sonraki uygun modele geçer. Manual modda seçtiğiniz model değiştirilmez; yerel modeller etkilenmez.
- **Kapanışta artık süreç kalmıyor.** Creative Studio'dan başlatılan oluşturma ve sağlık kontrolü işleri uygulama kapanırken iptal edilir; oluşturucu süreç ağacı (Node + headless Chrome) sonlandırılır.
- Gerçek test koşucusu Anthropic anahtarını da uygulamanın şifreli deposundan okur (anahtarı tekrar yapıştırmanız gerekmez).

### Doğrulananlar (özet)
- Birim/entegrasyon: 37 dosya, tümü PASS.
- E2E (kaynaktan): 53/53 PASS — ilk kez **gerçek ComfyUI + Z-Image Turbo** ile arayüzden görsel üretimi ve **gerçek Türkçe ses + FFmpeg** ile video adımları dahil.
- Gerçek modeller: Ollama gemma4:12b ile Orchestrator, Anthropic API (Opus 5.5, önbellek), Claude Code (API anahtarı modu, gerçek araç kullanımı ve iptal), OpenRouter yönlendirici (gerçek çağrı, karar kaydı, maliyet eşleşmesi).
- Kurulum: temiz kurulum, kurulu exe ile E2E, 0.5.0 → 1.0.0 yükseltme, kaldırma ve yeniden kurulum; paketin son kaynak kodunu içerdiği dosya özetleriyle doğrulandı.
Ayrıntı: rapor (git geçmişinde).

### Yükseltme
- 0.5.0 (veya daha eski) kuruluysa yeni kurulum dosyasını aynı klasöre kurun. Ayarlar, şifreli API anahtarları, projeler, oturumlar, sohbet geçmişi ve hafıza korunur. Bu sürümde veritabanı şema değişikliği yoktur (şema 13).
- "CodePartner ile aç" sağ tık menüsü yükseltmede korunur, kaldırmada silinir.
- Otomatik güncelleme yoktur.

### Bilinen sınırlamalar
- **Kurulum dosyası imzasızdır.** İlk çalıştırmada Windows SmartScreen "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir (Ek bilgi → Yine de çalıştır).
- **Claude Code abonelik modu** bu bilgisayarda kapalı (Ayarlar → Claude Agent'ta abonelik modu, beyanlar ve veri onayı sizin kararınız); API anahtarı modu çalışır.
- **OpenRouter ücretsiz modeller:** hesabınızın gizlilik ayarı ücretsiz (girdileri eğitimde kullanabilen) modellerin çoğunu engelliyor; https://openrouter.ai/settings/privacy. Bazı ücretsiz modeller sağlayıcı tarafında hız sınırına (HTTP 429) takılabilir.
- **Görsel düzenleme / stil dönüştürme** yok: ComfyUI kurulumunda yalnızca metinden görsel iş akışı var. Creative Studio bu kategorileri boş ve gerekçesiyle gösterir.
- **Lemo-Opuscar videoları sessizdir** (kütüphanenin ses katmanı entegre değil); Türkçe anlatım için `create_video` hattını kullanın.
- **Ahenk Cep** ses ağırlıkları CC BY 4.0'dır: üretilen sesleri yayımlarken atıf gerekir (metin Ses panelinde).
- Kararsız küçük bulut modelleri bir görevde çok sayıda çağrı yapıp bağlam sınırına ulaşabilir; görev kontrollü hatayla durur. Bulut modellerde oturum/proje bütçesi tanımlamanız önerilir.
- Free Mode terminal komutlarının (ör. `curl` ile ücretli bir API'ye istek) maliyetini denetleyemez; bunlar izin motorundan geçer.
