# CodePartner — Aşama 10.8 Raporu: Creative Skills Integration & Capability Registry

Tarih: 2026-11-16 · Dal: `main` · Sürüm: 0.5.0 (sürüm numarası değişmedi)

İşaretler: **PASS (gerçek)** bu bilgisayardaki gerçek kütüphane/servisle · **PASS (mock)** sahte dosya sistemi, sahte oluşturucu betiği ya da betiklenmiş modelle · **NOT TESTED** · **BLOCKED** (onay/kaynak bekliyor) · **FAIL**.

**Önemli ortam notu:** Test sırasında **Unreal Editor ve Blender açıktı** (GPU'da ≈5.6 GB kullanımda). Kural gereği GPU kullanan gerçek testler kullanıcıya sorulmadan çalıştırılmadı. Koddan film oluşturucuları (headless Chrome) bu yüzden **yazılım GL'si (SwiftShader, `CP_CREATIVE_SOFTWARE_GL=1`)** ile gerçek olarak çalıştırıldı: GPU belleğine dokunmaz, 2B sayfalarda çıktı aynıdır. Donanım GPU yolu ve Z-Image/vision ile gerçek yaratıcı çalıştırma **BLOCKED** (onay bekliyor, §7).

## 1. İncelenen skill'ler ve envanter

Kurulum, indirme ya da dosya silme yapılmadı. Bulunamayan şey tahminle doldurulmadı; aşağıdaki her satır diskteki dosyalardan doğrulandı.

| Skill / kaynak | Konum (doğrulandı) | Ne yapar | Model/servis | Yerel/Bulut | Ücret | İnternetsiz | Lisans · ticari kullanım | Sonuç |
|---|---|---|---|---|---|---|---|---|
| **mg-styles-15** (Claude skill `mg-styles` + kütüphane) | `~/.claude/skills/mg-styles/SKILL.md`, kütüphane `C:\Users\oztur\mg-styles-15` | 15 hareketli tasarım stili (flat vector, aurora/glass, Bauhaus, izometrik, synthwave, HUD…). Ajan HTML sayfası yazar; `harness/render.mjs` headless Chrome ile kare/MP4 üretir | puppeteer-core 25.12 + sistem Chrome, FFmpeg 9.0.2, Node 24 | Yerel | Ücretsiz | Evet | **MIT** (LICENSE, © 2026 Vincentwei1021) · ticari ✓; `lib/audio` içinde 103 CC0 örnek (SKILL.md'ye göre) | **Entegre** |
| **Lemo-Opuscar** (eklenti `lemolab/lemo-opuscar`) | eklenti `~/.claude/plugins/cache/lemolab/lemo-opuscar/bebbbe1aa92a`, pazar yeri klonu `~/.claude/plugins/marketplaces/lemolab`, kütüphane `C:\Users\oztur\lemo-opuscar` (commit `bebbbe1`) | 66 film stili (dark keynote, swiss motion, glass product, ukiyo-e…). `core/render/still.mjs` / `video.mjs` (Playwright headless Chrome) | playwright-core 1.63 + `ms-playwright/chromium_headless_shell-1243`, FFmpeg, `.venv` (numpy, faster-whisper, PyAV) | Yerel (ses katmanının Çince TTS'i edge-tts ile çevrimiçi; entegre edilmedi) | Ücretsiz | Evet (görüntü) | **MIT** (LICENSE, © 2026 LemoLab) · ticari ✓ | **Entegre** (görüntü). Kokoro ses modeli **kurulu değil** → kütüphanenin İngilizce anlatımı yok (isteğe bağlı bağımlılık olarak raporlanır) |
| **Z-Image Turbo** (CodePartner 10.2) | `%APPDATA%\CodePartner\runtimes\comfyui` | Metinden görsel | ComfyUI (127.0.0.1) | Yerel, GPU ≈8.1 GB (10.7 ölçümü) | Ücretsiz | Evet (kurulumdan sonra) | Model **Apache-2.0** · ticari ✓; ComfyUI GPL-3.0 (ayrı süreç, birlikte dağıtılmaz) | **Entegre** (mevcut servis, yeniden yazılmadı) |
| **Görsel kompozisyon analizi** | CodePartner içi | Görseli oturum modeline vision eki olarak verir + ölçütler | Oturumun vision destekli modeli | Model neredeyse orada | Ek ücret yok (LLM maliyeti normal yoldan) | Model yerelse evet | CodePartner | **Entegre** (vision yoksa kullanılamaz) |
| **kukumavnet-video** | `~/.claude/skills/kukumavnet-video` | Kukumav.Net markalı Türkçe seslendirmeli videolar (Lemo-Opuscar motoru üzerine) | **`google/gemini-3.8-flash-lite-tts` (OpenRouter `/audio/speech`)**, faster-whisper, Lemo-Opuscar | Hibrit | **Ücretli** | Hayır | `source: kukumav-internal`, LICENSE yok · iç kullanım | **Entegre edilmedi** (§3) |
| **apple-design** | `~/.claude/skills/apple-design` | Apple tarzı arayüz/hareket tasarım rehberi (metin) | — | — | — | — | LICENSE yok | **Entegre edilmedi**: çalıştırılabilir araç yok; `use_skill` ile zaten kullanılabilir |
| **li-carousel** | `~/.claude/skills/li-carousel` | LinkedIn doküman gönderisi metni + PDF önerisi | — | — | — | — | LICENSE yok | **Entegre edilmedi**: kendi oluşturucusu yok (rehber); `use_skill` ile kullanılabilir |
| li-audit, li-comment, li-dm, li-human, li-inbox, li-plan, li-post, li-profile, li-reply, li-repurpose | `~/.claude/skills/` | LinkedIn metin işleri | — | — | — | — | — | Kapsam dışı (görsel değil); Skills sayfasında zaten listeli |
| Eşitlenmiş Anthropic skill'leri (`~/.claude/skills/synced/…`: docx, pdf, pptx, deep-research…) | | Belge/araştırma | — | — | — | — | — | Kapsam dışı |

**Ortam (doğrulandı):** Node v24.22.1 (`C:\Program Files\nodejs`), Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`), FFmpeg 9.0.2 (winget), Python 3.12, NVIDIA RTX 4070 Ti 12 GB.

## 2. Mimari (çalışan sistemler yeniden yazılmadı; genişletildi)

| Modül | Görev |
|---|---|
| `src/shared/creative-types.ts` | Kayıt tipleri: kategori, görev, çalışma modu (local/cloud/hybrid), maliyet (free/paid/unknown), lisans, bağımlılık, sağlık, istatistik, yönlendirme kararı |
| `src/main/creative/adapter.ts` | **Standart adaptör**: `discover` (dosya/lisans/bağımlılık/stil), `schema` (girdi doğrulama), `risk` (izin motoru), `precheck`, `run` (ilerleme + iptal sinyali), `deepCheck`, `readStyle`. Kabuksuz süreç çalıştırıcı: iptal/zaman aşımında `taskkill /T /F` ile süreç ağacı (headless Chrome dahil) |
| `src/main/creative/registry.ts` | **Merkezi kayıt**: keşif önbelleği (30 sn), kullanılabilirlik (available/disabled/missing_deps/not_integrated/error), etkinleştirme, girdi doğrulama, görev uyumu, kaynak kapısı, istatistik + son hata (kalıcı), son çalıştırmalar, iptal, derin sağlık kontrolü. **Hata yalıtımı:** keşfi ya da çalışması patlayan adaptör yalnızca kendini etkiler |
| `src/main/creative/adapters/code-film.ts` | mg-styles-15 ve Lemo-Opuscar için tek ortak adaptör (her skill için ayrı entegrasyon kodu yok, yalnızca kütüphane tanımı) |
| `src/main/creative/adapters/local-media.ts` | Z-Image Turbo (mevcut `ImageContext`), kompozisyon analizi |
| `src/main/creative/discovered.ts` | Entegre edilmeyen skill'ler ve nedenleri (dosyalar okunarak), desteklenmeyen görevlerin gerekçesi |
| `src/main/creative/select.ts` | Yaratıcı yönlendirici (saf fonksiyon) |
| `src/main/creative/tools.ts` | `creative_catalog` (list / route / styles / style) ve `creative_run` |
| Orchestrator | 6 yeni kategori (`image_editing`, `style_transfer`, `ad_creative`, `social_visual`, `brand_design`, `creative_analysis`) + sınıflandırma kuralları; 8 yetenek (`motion_design`, `design_styling`, `ad_creative`, `social_visual`, `brand_design`, `creative_analysis`, `image_editing`, `style_transfer`) durumunu **kayıttan** alır. `motion_design` önceden "kurulu araç yok" idi; artık gerçek kütüphanelere bağlı |
| Kaynak yöneticisi | `creative` iş türü ve `gateCreative` (medya sınırına tabi), `measuredMB`, `availableVramMB` |
| Free Mode | `FreeModeGuard.assertCreative`: yalnızca `cost === 'free'` **ve** `execMode === 'local'` geçer; diğerleri engellenir ve kaydedilir |
| IPC | `creative:status / check / setEnabled / setManual / route / cancel`, olay `creative:event`; ayarlar yalnızca bu kanallarla değişir (`settings:update` kabul etmez) |
| Arayüz | Kenar çubuğu **Creative Studio**, Ajan Merkezi → **Yaratıcı yetenekler** sekmesi |

### 2.1 Koddan film akışı (mg-styles / Lemo-Opuscar)
1. Ajan `creative_catalog route` ile yeteneği ve sayfa sözleşmesini, `style` ile stil kılavuzunu (kütüphanenin kendi `prompts/*.md` / `styles/*/STYLE.md` dosyası) öğrenir.
2. Tasarımı proje içinde bir klasöre `index.html` olarak yazar (normal dosya araçları, değişiklik günlüğü).
3. `creative_run { capability, task, input: { film, mode: stills|video, times, output, size } }`.
4. Kayıt: etkin mi, bağımlılıklar tam mı, girdi geçerli mi, görev destekleniyor mu, Free/Manual kuralı, GPU kapısı.
5. Oluşturucu kütüphanenin **kendi betiğiyle** çalışır; çıktılar önce geçici klasöre, sonra projeye **yeni dosya** olarak kopyalanır (üzerine yazma yok, yarım dosya projeye düşmez); değişiklik günlüğüne kaydedilir.
   - mg-styles yalnızca kendi kökünü sunduğu için film `mg-styles-15/films/_codepartner/<geçici>` içine kopyalanır ve **iş bitince (hata/iptal dahil) silinir**; kütüphanenin başka dosyasına dokunulmaz.
   - Lemo-Opuscar dış klasörleri `/@film/` altında sunar; film projede kalır.

### 2.2 Yönlendirici (§5)
- Puan: görev uyumu (adaptörün görev başına kalite değeri) − VRAM yetersizliği (0.3; iş yine sıraya girebilir) − süre (≤0.15) − ücretli (0.2) / bilinmeyen maliyet (0.3) − son çalıştırma hatası (0.1).
- **Manual:** kullanıcının Creative Studio'da görev için seçtiği yetenek kullanılır; kullanılamıyorsa **başka yeteneğe geçilmez**; seçim yoksa otomatik seçim yapılmaz. `creative_run` seçili yetenekten farklısını **backend'de reddeder**.
- **Intelligent:** en yüksek puanlı uygun yetenek.
- **Free:** yalnızca ücretsiz + yerel; ücretli/fiyatı doğrulanmamış/hibrit yetenek aday bile olmaz ve `creative_run`'da `assertCreative` ile engellenir (Z-Image yolunda ayrıca 10.6'daki `assertMedia`).
- Görsel düzenleme ve stil dönüştürme için yetenek yok → karar "seçim yok" + doğrulanmış neden (ComfyUI'de yalnızca metinden görsel iş akışı var).

### 2.3 Güvenlik (§8)
- Tüm proje yolları `resolveWithinRoot` ile doğrulanır (proje dışı, ADS, UNC reddedilir); izin motoru `risk()` aynı doğrulamayı yapar.
- Oluşturma **`exec`** riskidir (bilinen sabit betik, `safe: true`): *Onay iste* modunda onay ister, *Otomatik*'te çalışır, ret kuralları ve yasaklı dizinler uygulanır. Analiz yalnızca proje içi `read`.
- Stil kılavuzları yalnızca ilgili kütüphanenin klasöründen okunur (`../` reddedilir). Bir adaptör başka bir kütüphanenin dosyalarına erişmez; mg-styles yalnızca kendi `films/_codepartner` hazırlık alanına yazar.
- API anahtarı gerektiren hiçbir yetenek entegre edilmedi. kukumavnet-video'nun anahtarı CodePartner'ın şifreli deposu (DPAPI) dışında, başka bir projenin `.env` dosyasından okuması entegre edilmeme nedenlerinden biridir.
- Kurulum/indirme yok: eksik bağımlılık yalnızca raporlanır ("Bağımlılık eksik").

## 3. Entegre edilen ve edilemeyen yetenekler

| Kategori | Entegre (aktif) | Entegre edilemeyen / desteklenmeyen ve nedeni |
|---|---|---|
| Image Generation | Z-Image Turbo (Görsel üretimi ayarı açık ve kuruluysa aktif) | — |
| Image Editing | **Yok** | ComfyUI kurulumunda yalnızca metinden görsel (denoise 1) iş akışı var; img2img/inpaint iş akışı ve modeli kurulu değil. Stil dönüştürme (görselden görsele) aynı nedenle yok. Arayüz bu kategoriyi boş ve nedeniyle gösterir |
| Design & Styling | mg-styles-15, Lemo-Opuscar | apple-design: yalnızca rehber metni |
| Marketing Creatives | mg-styles-15, Lemo-Opuscar (reklam kreatifi, sosyal medya görseli/klibi), Z-Image (fotoğraf tarzı) | li-carousel: rehber, oluşturucu yok |
| Brand Design | mg-styles-15, Lemo-Opuscar (marka renkleri/logo ajanın yazdığı sayfaya girer) | **kukumavnet-video**: (1) seslendirme ücretli bulut TTS (OpenRouter `/audio/speech`) → Free Mode'da çalışamaz, fiyatı CodePartner tarafından doğrulanamaz; (2) anahtarı ortam değişkeninden ya da başka bir projenin `.env` dosyasından (WSL yolu) okuyor → güvenlik kuralına aykırı; (3) tek markaya özel iş akışı. Claude Code skill'i olarak çalışmaya devam eder |
| Creative Analysis | Görsel kompozisyon analizi (oturum modeli vision destekliyorsa) | — |

Lemo-Opuscar'ın ses/müzik/miks katmanı (Kokoro TTS, edge-tts, sampler) entegre edilmedi: Kokoro modeli kurulu değil (indirme onay gerektirir), edge-tts çevrimiçi. Video **sessiz** üretilir; Türkçe anlatım gerekiyorsa CodePartner'ın yerel TTS'i/`create_video` hattı kullanılabilir.

## 4. Test sonuçları

### 4.1 Birim / entegrasyon (mock) — `tests/creative.test.ts`, 30 test
| # | Senaryo (şartname §9) | Sonuç |
|---|---|---|
| 1 | Skill keşfi: kütüphane, oluşturucu, bağımlılıklar, stiller, lisans (MIT/Apache/tanınmayan/yok); kütüphane yoksa "bağımlılık eksik" + neden; entegre olmayanlar nedenleriyle (ücretli TTS, dış `.env`) | PASS (mock) |
| 2 | Adapter: etkinleştir/kapat; keşfi patlayan adaptör yalıtılır; girdi doğrulama, devre dışı, desteklenmeyen görev, bilinmeyen yetenek → adaptör çağrılmaz | PASS (mock) |
| 3 | Hata yalıtımı: biri çökünce diğeri çalışır; istatistik/son hata kalıcı; geçersiz girdi hata sayılmaz | PASS (mock) |
| 4 | Bağımlılık: video için FFmpeg zorunlu; Kokoro isteğe bağlı | PASS (mock) |
| 5 | Gerçek skill çalıştırma (sahte oluşturucu betiği, gerçek süreç): mg hazırlık alanı + temizlik, lemo mutlak yol, üzerine yazmama, `index.html` yok, oluşturucu hatası (çıkış kodu + mesaj) | PASS (mock) |
| 6 | İptal: gerçek alt süreç ağacı sonlandırılır, "iptal" kaydı, hata sayılmaz; kayıttan `cancel(runId)`; mg iptalinde hazırlık alanı silinir | PASS (mock) |
| 7 | GPU kaynak yönetimi: GPU adaptörü `gate` ile (ihtiyaç MB) geçer, sonuçla serbest bırakılır; Z-Image kendi ComfyUI kapısını kullanır (çift kapı yok), ölçülen VRAM kayda yansır | PASS (mock) |
| 8 | İzin motoru: `exec` — Onay iste → onay, Otomatik → izin, ret kuralı → ret; proje dışı yol ve yanlış uzantı reddedilir; analiz = proje içi okuma | PASS (mock) |
| 9 | Kompozisyon analizi: vision yoksa çalışmaz; varsa görsel ek + ölçütler | PASS (mock) |
| 10 | Router: Intelligent (kalite/maliyet/VRAM), Free (ücretli/bilinmeyen/hibrit asla), Manual (seçim değişmez, kullanılamazsa geçiş yok, seçim yoksa otomatik yok), desteklenmeyen görev, son hata cezası | PASS (mock) |
| 11 | Lisans ve maliyet doğrulaması: `assertCreative` ücretsiz+yerel geçer; ücretli/bilinmeyen/bulut engellenir ve kaydedilir | PASS (mock) |
| 12 | Orchestrator: yaratıcı görevler doğru kategoriye; yetenek durumu kayıttan; "arka planı kaldır" → `image_editing` unsupported; Instagram görseli → `creative_*` araçları | PASS (mock) |
| 13 | Gerçek AgentRuntime (betikli model): **Free**'de ücretli yetenek backend'de engellenir (adaptör çağrılmaz, ihlal kaydı), ücretsiz yerel çalışır; **Manual**'de seçilen dışındaki reddedilir; **Intelligent**'ta `route`; araçlar yalnızca ana ajan ve yaratıcı rolde | PASS (mock) |

### 4.2 Gerçek kütüphaneler — `tests/live/creative.live.test.ts` (`CP_CREATIVE_SOFTWARE_GL=1`)
| # | Kontrol | Sonuç | Ayrıntı |
|---|---|---|---|
| C1 | Gerçek keşif | **PASS (gerçek)** | mg-styles: available, MIT, 15 stil · lemo-opuscar: available, MIT, 66 stil, eksik yalnızca isteğe bağlı Kokoro · entegre olmayan: kukumavnet-video (paid/hybrid), apple-design, li-carousel |
| C2 | mg-styles kareler | **PASS (gerçek)** | 2 PNG 1280×720, kareler farklı (hareket), 0.9 sn; hazırlık alanı boş; Türkçe karakterler doğru çizildi (görsel incelendi) |
| C3 | mg-styles MP4 | **PASS (gerçek)** | 640×360, 2.00 sn (ffprobe), 84 KB, 1.5 sn üretim |
| C4 | Lemo-Opuscar kareler | **PASS (gerçek)** | 2 JPG (geçerli JPEG), 0.6 sn |
| C5 | Lemo-Opuscar MP4 (sessiz) | **PASS (gerçek)** | 640×360, 2.00 sn, 1.3 sn üretim |
| C6 | Gerçek iptal (40 sn'lik video, 6. sn'de) | **PASS (gerçek)** | `cancelled`, 6.5 sn'de durdu; hazırlık alanı boş; çıktı yok; artık oluşturucu süreci 0 |
| C7 | Derin sağlık kontrolü | **PASS (gerçek)** | mg-styles 1 kare 860 ms; lemo-opuscar 1 kare 539 ms |
| C8 | Z-Image üzerinden `creative_run` | **BLOCKED** | GPU kullanır; Unreal/Blender açık — onay bekleniyor. Servisin kendisi 10.2/10.7'de gerçek GPU ile doğrulandı |
| — | Donanım GPU yolu (headless Chrome WebGL) | **BLOCKED** | Aynı nedenle; yalnızca yazılım GL ile çalıştırıldı |
| — | Kompozisyon analizi gerçek vision modeliyle (gemma4:12b) | **BLOCKED** | Ollama modeli GPU'ya yükler; onay bekleniyor |
| — | Ajanın uçtan uca gerçek modelle stilli tasarım üretmesi | **NOT TESTED** | Gerçek LLM + GPU gerektirir |

### 4.3 Regresyon
| Kontrol | Sonuç |
|---|---|
| `npm run typecheck` (node + web + e2e) | PASS |
| Birim/entegrasyon (`npm run isolated -- npx vitest run`) | PASS: 37 dosya, **476/476** (önceki 446 + 30 yeni) |
| E2E (`npm run isolated -- npm run test:e2e`, `CP_E2E_COMFY_RUNTIME=C:/yok/comfy`, `CP_CREATIVE_SOFTWARE_GL=1`) | PASS: **53/53** (önceki 52 + 1 yeni). Yeni adım gerçek ev dizinindeki skill'leri keşfeder: mg-styles ve lemo-opuscar **Aktif**, z-image **Bağımlılık eksik** (ComfyUI test için kapatıldı), 3 entegre olmayan; arayüzdeki her kartın durumu kayıtla aynı; mg-styles **gerçek deneme** (kütüphanenin oluşturucusu, 1 kare, 949 ms); kapat/aç; yönlendirme önizlemesi (görsel düzenleme → seçim yok; Free → yalnızca ücretsiz+yerel); Manual seçim kaydı/kaldırma; IPC retleri; Ajan Merkezi sekmesi. Gerçek ComfyUI görsel/video adımları GPU nedeniyle kapalı → NOT TESTED. Ekran görüntüleri `62-creative-studio.png`, `63-agents-creative.png` |

Bulunan ve düzeltilen hatalar:
| Sorun | Düzeltme |
|---|---|
| Creative Studio'da bir yetenek birden çok kategoride kart olarak tekrarlanıyordu (yinelenen `data-testid` ve anahtar `id`'leri; E2E'de "strict mode violation") | Her yetenek yalnızca ana kategorisinde kart; diğer kategorilerde "Bu kategoride de kullanılır" satırı |
| Yeni E2E adımında `page.waitForFunction(async …)` Promise'i hemen "doğru" saydığı için beklemeler gerçekte beklemiyordu (derin kontrol sonucu okunamadı) | Node tarafında IPC ile yoklayan `until()` yardımcısı; adım artık gerçekten bekliyor |
| Lemo-Opuscar açıklaması "68 stil" diyordu; kayıt `STYLE.md` içeren 66 stil buluyor | Açıklamalardan sabit sayı kaldırıldı; gerçek sayı rozet olarak gösterilir |
| Geçersiz girdi (ör. çıktı zaten var) yetenek hatası sayılıyor ve yönlendirmede puan düşürüyordu | `invalid_input` hata sayılmaz |
| Canlı iptal testinde artık süreç sayacı PowerShell sorgusunun kendisini sayıyordu | Sorgu kendi sürecini ve chrome/node dışını hariç tutar |

Değişen mevcut testler (beklenti gevşetilmedi):
- **E2E 10.4 adımı** "motion design kullanılamaz" varsayıyordu; o zaman kurulu araç yoktu. Artık motion design gerçek kütüphanelere bağlı olduğu için adım, arayüzdeki durumun **kayıttaki gerçek durumla aynı** olduğunu denetliyor (daha sıkı) ve "görsel düzenleme kullanılamaz" denetimi eklendi. Müzik/ses üretimi/video modeli için "kullanılamaz" denetimi aynen duruyor.
- `tests/orchestrator.test.ts` değişmedi; kayıt olmayan kurulumda motion design gerekçesi "motion design için entegre araç yok" olarak kalır.

## 5. Maliyet ve kaynak kullanımı
- Entegre yeteneklerin hepsi **yerel ve ücretsiz** ($0); kayıtlarda `costUsd: 0`. Ücretli tek skill (kukumavnet-video) entegre edilmedi.
- Headless Chrome oluşturucusu için VRAM **tahmini** 600 MB (ölçülmedi; kayıtta "tahmin" olarak yazılı). Z-Image için kaynak yöneticisinin ölçtüğü değer kullanılır (10.7'de 8106 MB).
- Oluşturma işleri zamanlayıcıda `creative` türünde ve **eşzamanlı medya sınırına** tabi; Kaynaklar panelinde "Yaratıcı" olarak görünür.
- Ölçülen süreler (yazılım GL, 2B sayfa): 2 kare 1280×720 ≈0.6–0.9 sn; 2 sn'lik 640×360 MP4 ≈1.3–1.5 sn.

## 6. Bilinen sorunlar ve sınırlamalar
1. **Donanım GPU ile oluşturma doğrulanmadı** (Unreal/Blender açıktı). Yazılım GL 3B/shader ağırlıklı stillerde (ör. 3D render, HUD) çok yavaş olabilir; bu stiller için GPU yolu gerekir.
2. **Lemo-Opuscar sesi yok:** video sessiz; kütüphanenin ses/müzik/miks katmanı (Kokoro, edge-tts, sampler) entegre edilmedi.
3. **mg-styles yazı tipleri:** kütüphanenin `assets/fonts/fonts.css` dosyasındaki yazı tipleri diskte yok (SKILL.md de belirtiyor); sözleşme metni ajana film klasörüne kendi OFL yazı tipini koymasını söyler.
4. **Chrome GPU VRAM'i tahmin:** süreç başına VRAM WDDM'de okunamadığı için ölçülmedi.
5. **Kompozisyon analizi** oturum modeline bağlı: vision yoksa kullanılamaz; bulut modelde görsel buluta gider (izin motorunun `cloudData` onayı bu araçta henüz istenmiyor — proje görseli, ekran görüntüsü değil). İyileştirme önerisi §8.
6. **Görev başına kalite puanları** adaptör tanımında sabit (ölçülmüş değil); Model Performansı gibi gerçek çalıştırmalardan öğrenme yok.
7. **Görsel düzenleme / stil dönüştürme** desteklenmiyor (iş akışı/model yok).

## 7. Onay bekleyen gerçek testler (BLOCKED)
GPU'yu kullanan uygulamalar kapalıyken (ya da kullanıcı onayıyla):
```
set CP_LIVE_COMFY=1
npx vitest run -c vitest.live.config.mts tests/live/creative.live.test.ts
```
`CP_CREATIVE_SOFTWARE_GL` verilmezse oluşturucular donanım GPU'sunu kullanır. Z-Image ve vision analizinin `creative_run` üzerinden gerçek çalıştırılması da bu adımda yapılmalı.

## 8. Sonraki aşama önerileri
1. ComfyUI img2img / inpaint iş akışı (kullanıcı onayıyla model indirme) → Image Editing ve Style Transfer kategorileri.
2. Lemo-Opuscar ses katmanı yerine CodePartner Türkçe TTS + FFmpeg miks: koddan filmlere anlatım.
3. Kompozisyon analizinde bulut model için `cloudData` onayı.
4. Gerçek çalıştırmalardan kalite/süre öğrenimi (Model Performansı ile birleşik).
5. kukumavnet-video için: anahtarın CodePartner şifreli deposundan verilmesi ve yerel TTS seçeneği eklenirse yeniden değerlendirme.

## 9. Commit'ler
- `Aşama 10.8a` — kayıt, adaptörler, yönlendirici, araçlar, orchestrator/Free Mode/kaynak entegrasyonu, IPC, 30 birim/entegrasyon testi
- `Aşama 10.8b` — Creative Studio görünümü, Ajan Merkezi sekmesi, E2E adımı, yazılım GL bayrağı, gerçek kütüphane testleri
- `Aşama 10.8 raporu` — bu rapor, README ve yol haritası
