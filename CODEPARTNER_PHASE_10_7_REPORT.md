# CodePartner — Aşama 10.7 Raporu: GPU Kaynak Yöneticisi ve Akıllı Model Zamanlayıcı

Tarih: 2026-11-16 · Dal: `main` · Sürüm: 0.4.0 (sürüm numarası değişmedi)

İşaretler: **PASS (gerçek)** bu bilgisayarın gerçek donanımı ve servisleriyle · **PASS (mock)** sahte çıktı, sahte HTTP sunucusu ya da betiklenmiş modelle · **NOT TESTED** · **FAIL**.

İlk test turunda Unreal Editor ve Blender açıktı (GPU'da ≈4.2 GB kullanımda); GPU'ya model yükleyen gerçek testler kullanıcı onayı beklenerek ertelendi. Kullanıcı Unreal'i kapattıktan sonra çalıştırıldı ve **7/7 geçti** (§5.1). O sırada `blender.exe` hâlâ çalışıyordu; GPU'da 9.2 GB boştu.

## 1. Mevcut yapı üzerine eklenenler
Var olan altyapı yeniden yazılmadı; şu bileşenlere bağlandı: `OllamaManager`, `ComfyService`, `TtsService`, `runFfmpeg`, `AgentRuntime.modelStream` (tek LLM geçiş noktası), Free Mode güvenlik katmanı, ayarlar ve IPC.

| Modül | Görev |
|---|---|
| `src/main/resources/hardware.ts` | Donanım izleme. GPU: nvidia-smi ile kullanım, VRAM, sıcaklık, güç ve güç sınırı. CPU kullanımı: `os.cpus()` farkıyla. CPU sıcaklığı: yalnızca ACPI termal bölgesi okunabiliyorsa. RAM. Disk: kullanıcı verisi ve Ollama model klasörü. Süreçler: Ollama, ComfyUI, TTS ve FFmpeg (RAM, CPU %). |
| `src/main/resources/vram.ts` | VRAM tahmini: GGUF boyutu + mimariden KV önbelleği + 600 MB çalışma payı. KV hesabı Ollama `/api/show` bilgisinden yapılır; katman başına KV başlığı, kayan pencereli katmanlar ve bağlam uzunluğu dahil. Yetersizlikte öneri üretir. |
| `src/main/resources/scheduler.ts` | Öncelikli iş zamanlayıcı. Saf `decide()` fonksiyonu ve `WorkloadScheduler` sınıfından oluşur. |
| `src/main/resources/manager.ts` | `ResourceManager`. Model yaşam döngüsü, görev öncesi yükleme, keep-alive/sabitleme, ölçüm kaydı, ComfyUI/TTS/FFmpeg kapıları, durum ve güvenli kapanış. |
| Arayüz | Kenar çubuğunda **Kaynaklar** paneli ve **Ayarlar → Kaynak yönetimi** bölümü. |

### Kurallar (kodda zorunlu)
- **Aktif görevi olan model boşaltılmaz.** Elle boşaltma `ResourceBusyError` ile reddedilir. Otomatik yer açma çalışan modele dokunmaz. Silme öncesinde de aynı denetim yapılır.
- **Çalışan görev sonlandırılmaz.** Yer açmak için yalnızca boştaki, sabitlenmemiş modeller boşaltılır (en eski kullanılan önce).
- **Model kendiliğinden değiştirilmez.** "Daha küçük model / düşük niceleme" yalnızca öneridir. İndirme yapılmaz.
- **Free Mode korunur.** Kaynak yöneticisi Free Mode denetiminden SONRA çalışır ve yalnızca seçilmiş yerel modeli hazırlar.
- **Sahte değer yok.** Okunamayan değer `null` olarak döner, arayüzde "—" ve nedeni gösterilir. Tahmin ile ölçüm ayrı alanlardadır ve dayanakları yazılıdır.

## 2. Özellikler
### 2.1 Donanım izleme
- **GPU** (`nvidia-smi --query-gpu`): kullanım %, bellek denetleyicisi %, VRAM (toplam/kullanılan/boş), sıcaklık, güç ve güç sınırı, sürücü. `[N/A]` alanlar `null` olur. nvidia-smi yoksa GPU listesi boş kalır ve neden yazılır.
- **Süreç başına VRAM:** Windows WDDM sürücüsü vermez (`[N/A]`). Bu yüzden `null` ve açıklama gösterilir. Model VRAM'i, yükleme öncesi/sonrası GPU farkından ve Ollama `/api/ps` değerinden ölçülür.
- **CPU sıcaklığı:** Bu bilgisayarda ACPI termal bölgesine yönetici izni olmadan erişilemiyor ("Access denied"). Değer "—" gösterilir, not: "CPU sıcaklığı Windows'ta yönetici izni olmadan okunamıyor". Deneme bir kez yapılır ve tekrarlanmaz.
- **Süreçler:** PowerShell `Get-Process` ile tek çağrıda Ollama süreçleri ve bilinen PID'ler (ComfyUI, TTS, etkin FFmpeg) okunur. RAM ve CPU % iki örnek arasındaki farktan hesaplanır.

### 2.2 VRAM zekâsı
- Tahmin, bağlam uzunluğunu (Ollama sunucusunda gözlenen değer), nicelemeyi (dosya boyutu zaten içerir) ve diğer yüklü modelleri hesaba katar. Kullanılabilir alan şöyle hesaplanır: `min(boş, toplam × VRAM hedefi − kullanılan)`, eksi henüz ölçüme yansımamış ayırmalar.
- Ölçüm varsa planlamada tahmin yerine ölçüm kullanılır. Ölçümler kalıcıdır (`app_settings` → `resources.measurements`).
- Yetersizlikte öneriler (Kaynaklar → "VRAM değerlendir"):
  - boştaki modelleri boşaltmak (kazanılacak MB ile)
  - görevi sıraya almak
  - sığan en büyük bağlam
  - daha düşük niceleme (kurulu değilse açıkça yazılır)
  - kurulu daha küçük model
- Örnek (gerçek): gemma4:12b, Unreal açıkken: "VRAM yetersiz: gereken ≈8634 MB, kullanılabilir 6746 MB … kısmen CPU'da çalışır".

### 2.3 Model yaşam döngüsü
- Durumlar: `unloaded / loading / loaded / running / idle / unloading / error`.
  - Ollama'da durum `/api/ps` ile aktif görev sayısından türetilir.
  - ComfyUI'de süreç, aktif iş ve "ağırlıklar GPU'da" bilgisinden türetilir.
  - TTS bir CPU modelidir; VRAM kullanmaz.
- **Görev öncesi hazırlık:** Bir Ollama modeli çağrılmadan önce bellekte değilse zamanlayıcı izniyle yüklenir. Yükleme süresi ve VRAM farkı ölçülür.
- **Görev sonrası karar:**
  - Sabitli model süresiz kalır (`keep_alive: -1`).
  - Keep-alive 0 ve otomatik boşaltma açıksa model hemen boşaltılır.
  - Diğer durumlarda ayardaki süre yeniden yazılır. Gerekçe: OpenAI uyumlu sohbet isteği Ollama'nın varsayılan keep-alive'ını uygular.
- **Sabitleme** (model kartında "Sabitle") kalıcıdır. Uygulama kapanırken sabitlediğimiz modeller boşaltılır; boşaltılmasaydı CodePartner kapandıktan sonra da VRAM'de kalırlardı.

### 2.4 Eşzamanlı iş zamanlayıcı
- **İş türleri:**
  - `llm` ve `image` GPU kullanır.
  - `tts` (CPU torch) ve `ffmpeg` GPU kuyruğuna girmez.
- **Sınırlar:**
  - VRAM hedefi (varsayılan %90)
  - RAM hedefi (%85)
  - eşzamanlı yüklü model (2)
  - eşzamanlı medya işi (2)
  - aynı Ollama modeline paralel istek (2)
- **Öncelik:** etkileşimli görev > Merkezi Orchestrator > kodlama ajanları > medya > arka plan. Sırayı kullanıcı değiştirebilir. Aynı öncelikte geliş sırası geçerlidir.
  - Ana sohbet çağrısı "etkileşimli" sayılır.
  - Orchestrator planlama/sentez çağrısı "orchestrator" önceliğindedir.
  - Alt ajanlar "kodlama", sıkıştırma "arka plan" önceliğindedir.
  - Ayarlardan yapılan önizlemeler "etkileşimli" önceliğindedir.
- **Öndeki GPU işi bekliyorsa** arkadaki GPU işleri onu atlayamaz. CPU işleri ve modeli zaten yüklü LLM işleri atlayabilir.
- **Bekletme** yalnızca bizim çalışan işlerimiz bitince yer açılacaksa yapılır. Açılmayacaksa (ör. VRAM'i Unreal kullanıyor) iş uyarıyla başlar ve kullanıcıya bildirilir. Böylece sonsuza dek bekleyen bir kuyruk oluşmaz. Kuyruk 3 sn'de bir dış değişikliklere göre yeniden değerlendirilir.
- **İptal ve kapanış:**
  - Bekleyen iş sinyalle ya da panelden iptal edilir.
  - Çalışan işte sahibinin iptali tetiklenir: sohbet görevi durur, ComfyUI `/interrupt` alır ve iş kuyruktan silinir, FFmpeg süreci sonlandırılır.
  - Hata ya da iptal sonrasında izin her zaman serbest bırakılır (`finally`).
  - Kapanışta bekleyenler reddedilir.
- **Sohbet bildirimi:** Model sırada beklerse ya da yetersiz kaynakla başlarsa sohbete bildirim düşer (`resource` olayı).

### 2.5 ComfyUI kaynak yönetimi
- **İzlenenler:** aktif iş akışı (etiket, `prompt_id`, adım, başlangıç), `/queue` (çalışan/bekleyen), model dosyaları, son hata, boşta kapanma zamanı.
- **Boşaltma:** ComfyUI'nin kendi `/free` uç noktasıyla (`unload_models`, `free_memory`) yapılır; süreç açık kalır. Üretim sürerken reddedilir.
- **Hata kurtarma:** Bellek yetersizliğinde (OOM) boştaki Ollama modelleri boşaltılır ve iş **bir kez** yeniden denenir. Yine OOM olursa hata iletilir.
- **Korunanlar:** Z-Image Turbo iş akışına ve ComfyUI'nin kendi model yönetimine dokunulmadı.
- **Önceki kancanın değişimi:** "Görsel üretiminden önce tüm LLM'leri boşalt" kancası kaldırıldı. Zamanlayıcı yalnızca boştaki modelleri boşaltır. Ayar kapalıysa (Ayarlar → Görsel üretimi → LLM'i boşalt) görsel işi için Ollama modeli boşaltılmaz.

### 2.6 Ollama kaynak yönetimi
- Yükleme ve boşaltma Ollama'nın kendi API'siyle yapılır: `/api/generate` (`keep_alive`) ve `/api/ps`.
- Aktif model takibi, bağlam uzunluğu (`/api/ps`) ve paralel istek sınırı sağlandı.
- Ollama'ya ulaşılamıyorsa görev öncesi yükleme denenmez; istek sağlayıcının kendi hatasıyla sonuçlanır.

### 2.7 Arayüz
- **Kaynaklar paneli** (2 sn'de bir yenilenir; olaylarla anında güncellenir):
  - GPU kullanımı, VRAM (hedef çizgisiyle), GPU sıcaklığı/güç, CPU, CPU sıcaklığı, RAM, tahmini VRAM boşalması.
  - Tahmini boşalma yalnızca güvenilir veri varsa gösterilir: keep-alive bitişi ya da ComfyUI'nin boşta kapanması. Çalışan GPU işinin bitişi bilinmediği için gösterilmez.
  - Aktif model kartları: ad, sağlayıcı, durum, ölçülen/tahmini VRAM (dayanak üzerine gelince), aktif görev, sıradaki iş sayısı, yükleme süresi, bağlam, boşalma zamanı, Boşalt ve Sabitle düğmeleri.
  - Bellekte olmayan modeller için VRAM değerlendirmesi.
  - İş listesi (öncelik, bekleme nedeni, uyarı, iptal) ve toplam sayaçlar.
  - ComfyUI kartı, yapay zekâ süreçleri ve diskler.
- **Ayarlar → Kaynak yönetimi:**
  - VRAM ve RAM hedefi
  - eşzamanlı model ve medya sayısı
  - Ollama paralel istek
  - keep-alive süresi
  - otomatik boşaltma ve otomatik sıralama
  - öncelik sırası (yukarı/aşağı)
- **Güvenlik sınırları:** Hem arayüzde kırpılır hem main şemasında reddedilir. VRAM %50–98, RAM %50–95, model 1–4, medya 1–4, paralel 1–8, keep-alive 0–1440 dk. Öncelik listesi her sınıfı tam bir kez içermelidir.

## 3. Bulunan ve düzeltilen hatalar
| Sorun | Düzeltme |
|---|---|
| Panelde model durum rozeti testte bulunamadı: `Badge` bileşeni `data-testid`'i DOM'a geçirmiyor (JSX'te tireli özellikler tip denetimine girmez) | Rozet `data-testid` taşıyan bir `span` ile sarıldı |
| Panelde uyarı renkleri uygulanmıyordu (`text-warn`/`bg-warn` temada yok) | Temadaki `warning` rengi kullanıldı |
| Erişilemeyen Ollama adresinde görev öncesi yükleme isteği sohbeti uzun süre bekletebilirdi (yükleme zaman aşımı 10 dk) | `/api/ps` yanıt vermezse önceden yükleme atlanır (testli) |
| Sunucu bağlamı bilinmeden yapılan tahmin 4096 varsayıyordu ama bunu söylemiyordu | Dayanağa "sunucu bağlamı henüz gözlenmedi, 4096 varsayıldı" eklendi |
| Panelde ComfyUI kurulu değilken kart kırmızı "Hata" görünüyordu (önceki "kurulu değil" yanıtı hata sayılıyordu); E2E ekran görüntüsünde fark edildi | Kurulu değilse durum "Bellekte değil", ad "kurulu değil" notuyla gösterilir, hata alanı boş kalır (testli) |

### Değişen mevcut testler (beklenti gevşetilmedi)
- **`tests/image.test.ts`:** Eski "yürütme hatası iletilir" testi `CUDA out of memory` mesajı kullanıyordu. Yeni OOM kurtarması bu hatada işi bir kez yeniden denediği için test düştü. Test ikiye ayrıldı:
  - OOM dışı hata yeniden denenmeden aynen iletilir (ComfyUI'ye tek iş gider).
  - OOM'da kurtarma ve yeniden deneme yapılır; ikinci OOM'da hata iletilir (ComfyUI'ye tam iki iş gider).
- **E2E 10.1 adımı:** Eski adım, sohbet adımlarından sonra gemma4:12b'nin bellekte olmadığını varsayıyordu. Bu varsayım yalnızca sahte sunucunun sohbette modeli yüklememesinden kaynaklanıyordu. Artık önce modelin **görev öncesi gerçekten yüklendiği** (`keep_alive: '10m'` isteği) doğrulanıyor, sonra eski yükle/boşalt denetimleri aynen yapılıyor.

## 4. Test senaryoları (şartname §10)
| # | Senaryo | Birim / entegrasyon (mock) | Gerçek donanım |
|---|---|---|---|
| 1 | GPU kullanımının doğru okunması | PASS (mock): gerçek nvidia-smi satırı, `[N/A]`, nvidia-smi yok | **PASS (gerçek)**: RTX 4070 Ti; toplam ve kullanılan VRAM bağımsız nvidia-smi ölçümüyle birebir; sıcaklık 29 °C, güç 7.3 W |
| 2 | VRAM ölçümü | PASS (mock): gemma4 mimarisinden KV (32768 bağlamda 832 MB), yükleme sırasında GPU farkı ölçümü ve kalıcılığı | **PASS (gerçek)**: gemma4:12b ölçülen 8406 MB; bağımsız nvidia-smi farkı 8408 MB. Tahmin 32768 bağlamda 9082 MB (%8 fazla, güvenli yönde) |
| 3 | Model yükleme | PASS (mock): görev öncesi yükleme, keep-alive, tekrar yüklememe, sonrasında boşta durumu | **PASS (gerçek)**: görev öncesi yükleme 7.1 sn; durum running → idle; gerçek üretim çalıştı; keep-alive (2 dk) uygulandı; tahmini boşalma süresi gösterildi |
| 4 | Model boşaltma | PASS (mock): `keep_alive: 0`, dosya silinmez | **PASS (gerçek)**: 9131 MB VRAM geri verildi |
| 5 | Aktif görevde boşaltmama | PASS (mock): elle, otomatik, silme öncesi; görev bitince serbest | **PASS (gerçek)**: aktif görev sırasında elle boşaltma reddedildi, model Ollama `/api/ps`'te bellekte kaldı |
| 6 | VRAM yetersizliği | PASS (mock): bekleme / uyarıyla başlama / yalnızca boştaki modeli boşaltma / VRAM hedefi / öneriler | Gerçek öneri üretimi PASS (gerçek): Unreal açıkken gemma4:12b için "VRAM yetersiz" + öneri |
| 7 | ComfyUI kaynak takibi | PASS (mock): kapı, aktif iş, `/queue`, `/free`, OOM kurtarma, kapı reddinde iş gönderilmemesi, panel görünümü | **PASS (gerçek)**: soğuk başlatma + 768² görsel 30 sn; aktif iş akışı (`prompt_id`) ve `/queue` (1 çalışan) izlendi; ölçülen VRAM 8106 MB (süreç payı dahil); görsel istemle uyumlu; `/free` ile boşaltıldı |
| 8 | Ollama kaynak takibi | PASS (mock): `/api/ps` bağlam, durum, erişilemezlik | Yüklemesiz kısım **PASS (gerçek)**: gerçek Ollama süreci izlendi, `/api/tags` + `/api/show` |
| 9 | Paralel görev yönetimi | PASS (mock): CPU işleri GPU işini beklemez, medya ve paralel istek sınırları | **PASS (gerçek)** (CPU işi): gerçek FFmpeg işi zamanlayıcıdan `gpu:false` olarak geçti |
| 10 | Görev kuyruğu | PASS (mock): öncelik sırası, kullanıcı sırası, GPU işinin atlanmaması, periyodik yeniden değerlendirme | — |
| 11 | İşlem iptali | PASS (mock): sinyal, panel, çalışan iş; ComfyUI iptalde `/interrupt` + kuyruktan silme | **PASS (gerçek)**: çalışan FFmpeg süreci iptal edildi; 30 adımlık ComfyUI işi iptal edildi; iş kaydı ve aktif iş temizlendi |
| 12 | Hata sonrası serbest bırakma | PASS (mock): zamanlayıcı ve gerçek AgentRuntime (akış hatasında `release:failed`) | PASS (gerçek): ComfyUI iptalinden sonra zamanlayıcıda iş kalmadı |
| 13 | Kapanışta güvenli temizlik | PASS (mock): bekleyenler reddedilir, sabit model boşaltılır, yeni iş kabul edilmez | E2E: uygulama iki kez açılıp kapandı (§5) |
| 14 | Free Mode kurallarının korunması | PASS (mock, gerçek AgentRuntime): ücretli model güvenlik katmanında engellenir ve kaynak yöneticisine **hiç ulaşılmaz**; Free + yerel modelde yalnızca seçilen yerel model hazırlanır | — |

## 5. Test sonuçları
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 30 dosya, **416/416** (önceki 379 + 37 yeni) |
| Gerçek donanım (`tests/live/resources.live.test.ts`) | PASS: **7/7** (gerçek): GPU yüklemesiz 4 + `CP_LIVE_GPU=1` ile 2 (gemma4:12b) + `CP_LIVE_COMFY=1` ile 1 (Z-Image) |
| E2E (`npm run isolated -- npm run test:e2e`) | PASS: **44/44** (önceki 42 + 2 yeni). Gerçek ComfyUI görsel/video adımları GPU nedeniyle kapatıldı (`CP_E2E_COMFY_RUNTIME` boş yol) → "ortam yok — atlandı" = **NOT TESTED**; gerçek Türkçe ses adımı çalıştı (CPU) |

Yeni birim testleri (`tests/resources.test.ts`, 35 test; `tests/image.test.ts` +2):
- donanım ayrıştırıcıları ve izleyici
- VRAM tahmini, öneriler ve `decide()` kararları
- zamanlayıcı: paralel, kuyruk, iptal, hata ve kapanış
- `ResourceManager`: sahte Ollama HTTP sunucusuyla
- ayar sınırları ve kalıcılık
- gerçek AgentRuntime ile LLM geçiş noktası ve Free Mode

E2E (yeni adımlar):
- **Kaynaklar (10.7):**
  - Panel gerçek ölçümü gösterir (bu bilgisayarın GPU'su; CPU sıcaklığı "—" ve nedeni).
  - ComfyUI ve TTS kartları görünür.
  - Model kartında yükle → sabitle (`keep_alive: -1`) → sabiti kaldır → boşalt (`keep_alive: 0`) akışı çalışır.
  - Bellekte olmayan model için VRAM değerlendirmesi yapılır.
  - Geçersiz anahtar IPC'de reddedilir.
  - Ayarlarda değer değişir; sınır dışı değer arayüzde kırpılır, IPC'de reddedilir; öncelik sırası değişir.
- **İkinci açılış:** Kaynak ayarları korunur.
- **Ekran görüntüleri:** `50-resources.png`, `51-resource-settings.png`.

### 5.1 Gerçek GPU ölçümleri (Unreal kapalı)
| Ölçüm | Değer |
|---|---|
| gemma4:12b yükleme öncesi / sonrası VRAM | 2503 MB → 10911 MB (fark 8408 MB) |
| Kaynak yöneticisinin ölçtüğü | 8406 MB, "yükleme öncesi/sonrası GPU belleği farkı" |
| Tahmin (32768 bağlam, f16 KV, 600 MB pay) | 9082 MB (gerçeğin %8 üstünde) |
| Yükleme süresi | 7.1 sn |
| Zamanlayıcı uyarısı | "VRAM yetersiz (gereken ≈8634 MB, kullanılabilir ≈8551 MB): model kısmen CPU'da çalışabilir". Planlama, sunucu bağlamı henüz gözlenmediği için 4096 bağlamla yapıldı. Kullanılabilir alan %90 VRAM hedefiyle hesaplandı. Model gerçekte tamamen sığdı (8.4 GB); uyarı, hedefin bıraktığı payı korumak için temkinli tarafta kaldı. Bundan sonraki planlamalar ölçülen 8406 MB'ı kullanır. |
| Görev sonrası | idle; keep-alive bitişi ≈2 dk sonra |
| Boşaltma | 10925 MB → 1794 MB (9131 MB geri verildi) |
| Z-Image (ComfyUI) soğuk başlatma + 768² görsel | 30 sn; ölçülen VRAM 8106 MB (ComfyUI süreç payı dahil) |
| Test sonrası | Ollama'da yüklü model yok, ComfyUI süreci yok, VRAM 1283 MB |

## 6. Bilinen sınırlamalar ve doğrulanamayanlar
1. **E2E'de gerçek ComfyUI adımları** (arayüzden görsel/video) bu aşamada çalıştırılmadı; ilk turda GPU meşguldü. ComfyUI kaynak takibi gerçek donanımda ayrı testle doğrulandı (§5.1).
2. **CPU sıcaklığı bu bilgisayarda okunamıyor.** Yönetici izni olmadan ACPI termal bölgesine erişim yok; çekirdek sıcaklığı için ayrıca sürücü/araç (ör. LibreHardwareMonitor) gerekir ve bu aşamada eklenmedi.
3. **Süreç başına VRAM** Windows WDDM'de raporlanmıyor. Model VRAM'i GPU farkıyla ölçülür; aynı anda başka bir uygulama bellek değiştirirse ölçüm sapabilir. Bu nedenle 256 MB'tan küçük ya da negatif fark ölçüm sayılmaz.
4. **KV önbelleği tahmini** f16 KV ve 600 MB sabit pay varsayar. Ollama'nın KV nicelemesi (`OLLAMA_KV_CACHE_TYPE`) ya da görsel projektör gibi ek bileşenler gerçek değeri değiştirebilir. Gerçek ölçüm alındığında planlama ölçümü kullanır.
5. **Sunucu bağlam uzunluğu** yalnızca bir model yüklüyken (`/api/ps`) görülebilir. Gözlenene kadar tahmin 4096 varsayar ve bunu dayanakta yazar. Gözlenen değer kalıcı olarak saklanır.
6. **"Görsel için LLM'i boşaltma" ayarı yaklaşık uygulanıyor:** Kuyrukta bekleyen bir görsel işi varken Ollama modeli otomatik boşaltılmaz. Aynı anda bir LLM işi de yer bekliyorsa o iş için de boşaltma yapılmaz.
7. **Çalışan GPU işinin bitiş süresi tahmin edilmiyor.** ComfyUI ilerleme akışı (websocket) okunmuyor; panel bunu açıkça yazar.
8. **LM Studio modelleri yönetilmiyor;** yalnızca Ollama, ComfyUI, TTS ve FFmpeg yönetiliyor.

### 6.4 GPU testlerini yeniden çalıştırmak için
GPU'yu kullanan uygulamalar (Unreal, oyunlar) kapalıyken:
```
set CP_LIVE_GPU=1
set CP_LIVE_COMFY=1
npx vitest run -c vitest.live.config.mts tests/live/resources.live.test.ts
```
Bu komut gemma4:12b'yi gerçekten yükler. Ardından şunlar ölçülür: yükleme süresi, VRAM farkının bağımsız nvidia-smi ölçümüyle tutarlılığı, aktif görevde boşaltmanın reddi ve modelin bellekte kalması, keep-alive bitişi, boşaltmada VRAM'in geri verilmesi. ComfyUI tarafında gerçek görsel, aktif iş akışı izleme, iptal ve `/free` denenir.

## 6A. Ek: OpenRouter hesap politikası engeli (10.5.1 R5 bulgusu) ve gerçek sağlayıcı testleri

Bu aşamada kullanıcı OpenRouter anahtarını uygulamanın şifreli deposuna ekledi. Gerçek testler artık anahtarı oradan okuyor (`scripts/app-secret.cjs`, `d00838f`). Anahtar hiçbir yere yazılmıyor; OpenRouter `/key` doğrulaması HTTP 200 döndü.

### Düzeltme: yönlendirici hesabın engellediği modeli atlar
**Sorun:** Yönlendirici en ucuz seçenek olarak `:free` modelleri seçiyordu. Kullanıcının OpenRouter gizlilik ayarı ise bu modelleri engelliyor; OpenRouter HTTP 404 döndürüyor: "guardrail restrictions and data policy … Free model training violation (account settings)".

**Yapılanlar:**
- **`ModelRouter.markAccountBlocked`:**
  - Engel tanınır; model 1 saat boyunca kullanılamaz sayılır.
  - "Free model training" engelinde aynı sağlayıcının tüm $0 modelleri de bu süre boyunca kullanılamaz sayılır.
  - Kayıt ve karar bu engeli gerekçesiyle gösterir.
- **Engeli kaydeden yerler:** tek LLM geçiş noktası (`modelStream`, tüm modlarda) ve orchestrator yedeği (`routeFallback`).
- **Kayıt önbelleği hatası:** Önbellekten dönen kayıt engeli uygulamıyordu; düzeltildi.
- **Yedek kuralı (`pickFallback`, `accountBlocked`):** Engellenen ücretsiz modelden ücretli modele onaysız geçiş yalnızca şu koşullarda yapılır:
  - Tanımlı bir bütçe olmalı.
  - Adayın tahmini maliyeti bilinmeli ve bütçeyi aşmamalı.
  - Sabitlenen ya da elle seçilen model yine otomatik değiştirilmez.
  - Engel dışındaki sağlayıcı hatalarında ücretsizden ücretliye geçiş için yine onay gerekir.
- **Testler:** `tests/model-router.test.ts`'e 4 yeni test eklendi. Birim/entegrasyon: **420/420**.

### Gerçek sonuçlar (`npm run test:real -- router --max-usd 0.02`, `… free`)
| Kontrol | Sonuç | Ayrıntı |
|---|---|---|
| R1 yetenek kaydı | **PASS (gerçek)** | gemma4:12b (tools/vision/reasoning sağlayıcıdan doğrulanmış) |
| R2 gerçek katalog seçimi | **PASS (gerçek)** | 460 OpenRouter modeli, fiyatlar sağlayıcıdan |
| R3a / R3b orchestrator + görev başına karar | **PASS (gerçek)** | Gerçek Gemma; 2 görev kararı, ajan bağlantısı, kullanım uyuşmazlığı 0. Önceki FAIL bir test düzeneği hatasıydı: 10.6'dan beri varsayılan Manual modda yönlendirme kapalı. Test Intelligent modu seçecek şekilde düzeltildi (`d00838f`) |
| R4 sabit rol | NOT TESTED | Gerçek model planı sabitlenen role düşen bir görev üretmedi |
| **R5a hesap engeli** | **PASS (gerçek)** | İlk seçim `liquid/lfm-3-1.7b:free` → OpenRouter 404 (hesap politikası). Engel kaydedildi; yeniden kararda bu model ve $0 modeller elendi; bütçe içindeki ücretli `inclusionai/ling-3.0-tiny` (tahmini $0.0002) seçildi |
| R5 gerçek bulut yanıtı ve maliyet eşleşmesi | **FAIL (sağlayıcı)** | Seçilen model yanıt vermedi: test çağrısı "The operation was aborted due to timeout" ile kesildi. Doğrudan istekte de 90 sn içinde yanıt gelmedi. OpenRouter `/key` kullanımı $0 (ücret alınmadı). Test merkezi modeli sabitlediği için zaman aşımında başka modele geçilmedi. Gerçek bulut yanıtıyla karar kaydı ve maliyet eşleşmesi bu nedenle hâlâ doğrulanamadı |
| Free F1–F3 | **PASS (gerçek)** | Ücretsiz katalog (ada güvenilmez), uç nokta fiyat doğrulaması, ücretli oturum modeli yerine doğrulanmış $0 model |
| Free F4 | **PASS (gerçek)** | Gerçek Gemma ile Free Mode görevi: 1 çağrı, 301 token, $0 |
| Free F5 gerçek ücretsiz sohbet | NOT TESTED | Test yazılmamış (yer tutucu). Hesap ayarı ücretsiz modelleri engellediği için yazılsa da şu an 404 alır |

**Bilinen eksik:** Test düzeneğindeki `SpendGuard`, maliyeti bilinmeyen çağrıyı (zaman aşımı) $0 kaydetti. Gerçek harcamanın $0 olduğu OpenRouter `/key` ile ayrıca doğrulandı.

## 7. Commit'ler
- `Aşama 10.7a` — backend (kaynak yöneticisi, zamanlayıcı, izleme, servis kancaları, IPC, ayarlar)
- `Aşama 10.7b` — arayüz (Kaynaklar paneli, Ayarlar → Kaynak yönetimi, sohbet bildirimi)
- `Aşama 10.7c` — testler, düzeltmeler (rozet test kimliği, uyarı rengi, erişilemeyen Ollama, tahmin dayanağı)
- `Aşama 10.7 raporu` — bu rapor, README ve yol haritası
- `d00838f` — gerçek testler anahtarı uygulamanın şifreli deposundan okur; router testi Intelligent modda; çalışmayan yerel servis hata gibi gösterilmez
- `Yönlendirici: hesap politikası engeli` — §6A
