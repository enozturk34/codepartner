# Önerilen Model Kurulumları (Aşama 10.0)

Tarih: 2026-11-15 · Hedef sistem: RTX 4070 Ti 12 GB (≈10.5 GB kullanılabilir), 64 GB DDR5, C: üzerinde 860 GB boş NVMe.

**Bu belge yalnızca öneridir. Hiçbir şey indirilmedi veya kurulmadı.** Her kurulum kullanıcı onayıyla, ayrı bir adımda yapılmalı.

Güven etiketleri: **[kart]** = resmi model kartı veya resmi doküman · **[blog]** = üçüncü taraf kaynak, doğrulanmadı · **[tahmin]** = parametre sayısı ve bant genişliğinden hesaplandı, ölçülmedi.

## 1. Önce gerekenler (model değil, araç)

| Öğe | Neden | İndirme | Lisans | Not |
|---|---|---|---|---|
| **FFmpeg 7+** (Windows, PATH'e) | Lemo-Opuscar ve MG-Styles-15 MP4 üretemiyor; video ve ses hatlarının neredeyse hepsi ister | ≈100–200 MB | LGPL/GPL (derlemeye göre) | En yüksek öncelik, düşük risk |
| **Yerel LLM sunucusu**: Ollama **veya** LM Studio onarımı | Aşama 8.1'deki 18 gerçek model testi ve 9.x yerel kullanım ölçümleri bunu bekliyor | Ollama ≈1 GB | MIT (Ollama) | LM Studio kurulu ama açılışta çöküyor; onarım ya da yeniden kurulum kullanıcı kararı. CodePartner'ın doğrulama komutu `--provider ollama --model gemma4:12b` için hazır |
| **ComfyUI** (portable veya Desktop) | Görsel, video ve MiniMax iş akışları için çalışma zamanı | ≈2–5 GB (torch dahil) | GPL-3.0 | Kurulu PyTorch yok; portable paket kendi Python ve torch'unu getirir |

## 2. Aday modeller

### 2.1 Dil modelleri (CodePartner ajanı)

| Model | Boyut | İndirme | VRAM | RAM | Disk | Beklenen performans | Lisans | Amaç |
|---|---|---|---|---|---|---|---|---|
| **Gemma 4 12B it** (Q4_K_M GGUF) | 12B | **7.12 GB** [kart: unsloth] (Q5_K_M 8.41 · Q6_K 9.79 · Q8_0 12.7) | 6.7 GB (Q4_0, KV hariç) [kart: Google] → 16–32K bağlamla ≈8.5–10 GB [tahmin] | 16 GB | 8 GB | Tamamı GPU'da ≈40–60 token/sn [tahmin]. LiveCodeBench v6 %72.0 (Google bildirdi) [blog] | Apache-2.0 [kart] | **Varsayılan yerel kodlama ve ajan modeli.** Metin, görüntü, video, ses girişi |
| **Gemma 4 E4B** (Q4) | 4B etkin | ≈3–5 GB | 4.5 GB (Q4_0) [kart] | 8 GB | 5 GB | Çok hızlı, ≈80–120 token/sn [tahmin] | Apache-2.0 | Yönlendirici, özetleyici, bağlam sıkıştırma, yerel ses girişi |
| **Gemma 4 26B A4B** (MoE, Q4) | 26B toplam / ≈4B aktif | ≈15–16 GB | 14.4 GB (Q4_0) [kart]: **sığmaz**, uzman katmanları RAM'e boşaltılır | 32 GB+ | 16 GB | ≈15–25 token/sn uzman boşaltmayla [tahmin]. 12B'den daha yetenekli | Apache-2.0 | Daha zor görevler için ikinci yerel seviye (yönlendiricinin "kalite" tercihi) |
| Gemma 4 31B (zaten var, topluluk ince ayarı) | 31B | — | 17.5 GB (Q4_0) [kart]: sığmaz | 32 GB+ | — | ≈3–7 token/sn [tahmin] | Temel Apache-2.0 | Ajan için önerilmez (sansürsüz ince ayar, yavaş). Silinmemeli, kullanıcıya ait |
| Qwen 3.5 9B / Qwen 3.6 35B-A3B | 9B / 35B MoE | — | 12 GB'a sığar / uzman boşaltma | — | — | Uzun ajan oturumları için öneriliyor [blog] | Doğrulanmadı | Alternatif; model kartları bu denetimde doğrulanmadı |

### 2.2 Türkçe konuşma sentezi (TTS)

| Model | Boyut | İndirme | VRAM | RAM | Disk | Beklenen performans | Lisans | Amaç |
|---|---|---|---|---|---|---|---|---|
| **EMA Lightning** (`canberkkkkkk/ema-lightning`) | 8.6M (5.6M DiT + 3M vokoder) | ≈34 MB [kart] | 0.28 GB (PyTorch), 1.39 GB (64'lük toplu) [kart, RTX 4090] | <1 GB | <100 MB | RTX 4090'da `.lightning()` ile 440× gerçek zaman; CPU'da ≈6× (RTF 0.166) [kart]. 4070 Ti'de yine gerçek zamanın çok üstünde [tahmin] | Apache-2.0, ticari kullanım dahil [kart] | Hızlı, nötr Türkçe anlatım (48 kHz). Lemo-Opuscar videoları ve CodePartner sesli yanıt için ana aday. `pip install ema-lightning` |
| **Ahenk Cep** (`ozgurguler/ahenk-cep-tr`) | 8.6M (EMA Lightning mimarisi, Ahenk'ten damıtma) | ≈17 MB [kart] | Tarayıcıda (WebGPU/WASM) | — | <50 MB | 4, 8 veya 16 adım kalite ayarı [kart] | Kod Apache-2.0, ağırlık **CC-BY-4.0** (atıf gerekir) [kart] | Tarayıcı ve Electron renderer içinde, sunucusuz Türkçe TTS. Yalnızca nötr ton |
| **VoxCPM2** (`openbmb/VoxCPM2`) **+ Ahenk LoRA** (`ozgurguler/ahenk-tts-tr`) | 2B + 36.2M LoRA (r=64) | Temel model ≈4–5 GB [tahmin: 2B × bf16; kart boyut vermiyor] + LoRA **138 MB** [kart] | ≈8 GB [kart: VoxCPM2] | 16 GB | ≈6 GB | VoxCPM2 RTX 4090'da RTF ≈0.30 [kart]. **Ahenk LoRA kartında A100'de RTF 2.28**, yani gerçek zamandan yavaş [kart]. 4070 Ti'de daha da yavaş olması beklenir [tahmin] | VoxCPM2 Apache-2.0; LoRA **CC-BY-4.0** [kart] | **Duygulu** Türkçe ses (öfkeli, neşeli, üzgün, sakin, şaşkın, empatik, gülme). Gerçek zamanlı değil; çevrimdışı anlatım için. Python 3.10+, torch 2.5+, CUDA 12+; `voxcpm` belirli bir git commit'inden, ayrıca `trnorm` |

### 2.3 Görsel üretimi (ComfyUI)

| Model | Boyut | İndirme | VRAM | RAM | Disk | Beklenen performans | Lisans | Amaç |
|---|---|---|---|---|---|---|---|---|
| **Z-Image Turbo** (`Tongyi-MAI/Z-Image-Turbo`) | 6B | INT8 ≈6.2 GB [blog]; bf16 daha büyük | Kart: "16 GB tüketici GPU'suna rahat sığar" [kart]; 12 GB'ta fp8/int8 ile [blog] | 32 GB | ≈15–20 GB (kodlayıcı ve VAE dahil) | 8 adım (NFE) [kart]; 1024² görüntü saniyeler mertebesinde [tahmin] | Apache-2.0 [kart] | Genel görsel ve kapak üretimi. Çince ve İngilizce metin çizimi [kart]; Türkçe metin belirtilmemiş |
| FLUX.2 [klein] 4B | 4B | — | ≈8–13 GB, hassasiyete göre [blog] | 32 GB | — | — | Apache-2.0 [blog] | Alternatif. 9B ve [dev] sürümleri ticari olmayan lisanslı [blog] |
| **MiniMax H3 Image** (`vyrekai/minimax-h3-image-comfyui-workflows`) | Difüzyon int8 + Qwen3-VL 32B kodlayıcı | **≈38 GB**; isteğe bağlı istem genişletici ile ≈45 GB [kart]: difüzyon 21 GB, kodlayıcı 15.7 GB, genişletici 7.3 GB, VAE 1.2 GB | 8, 12 ve 16 GB iş akışları var; 8 GB'lık testte en fazla 3.7 GB [kart] | 24 GB test edilmiş, 32 GB "daha güvenli" [kart] | 38–45 GB SSD | 16 MP çıktı; küçük kartta aynı sonuç, daha yavaş [kart] | İş akışları Apache-2.0. Model **MiniMax H3 Image Community License**: yıllık gelir 1 milyon USD'yi aşarsa veya üçüncü taraflara barındırılan hizmet sunulursa MiniMax'ten yazılı izin gerekir [kart] | Yüksek çözünürlüklü üretim. Özel düğüm gerekmez; ComfyUI ≥0.45.3 |

### 2.4 Video üretimi

| Model | Boyut | İndirme | VRAM | RAM | Disk | Beklenen performans | Lisans | Amaç |
|---|---|---|---|---|---|---|---|---|
| **LTX-2.3** (`Lightricks/LTX-2.3`) | 22B | bf16 çok büyük; GGUF Q4 ≈10 GB, Q3_K_M daha küçük [blog]; ayrıca metin kodlayıcı ve yükselticiler | NVIDIA: 16 GB VRAM + 64 GB RAM önerir. 12 GB'ta 540p ve 3 sn klip [blog: NVIDIA rehberi] | **64 GB (sizde var)** | 30–50 GB [tahmin] | Damıtılmış sürüm 8 adım, CFG 1 [kart]. 12 GB'ta yavaş, boşaltmalı [blog] | Kod Apache-2.0 [GitHub]; ağırlıklar "LTX-2 Community License" [kart]. Ticari koşullar bu denetimde doğrulanmadı | **Ses ve videoyu birlikte** üretir [kart]. Daha önce denenip kaldırılmış (LOCAL_AI_ENVIRONMENT §6) |
| Wan 2.2 TI2V-5B | 5B | ≈10 GB | ComfyUI yerel boşaltmayla "8 GB'a iyi sığar" [blog] | 32 GB | 15 GB | 720p kısa klipler, dakikalar mertebesinde [tahmin] | Apache-2.0 | Daha hafif metinden veya görüntüden video. 14B GGUF 12 GB'ta yavaş [blog] |

### 2.5 Müzik ve ses

| Model | Boyut | İndirme | VRAM | RAM | Disk | Beklenen performans | Lisans | Amaç |
|---|---|---|---|---|---|---|---|---|
| **ACE-Step 1.5** (turbo) | 2B DiT + LM | ≈5–10 GB [tahmin] | <4 GB (turbo) [blog: proje README'si]; XL 4B için ≥12 GB, boşaltma ve nicemlemeyle | 16 GB | 10–20 GB | RTX 3090'da şarkı başına <10 sn [blog] | MIT [blog] | Şarkılı ve şarkısız müzik; LoRA destekli; resmi ComfyUI desteği var |
| Whisper large-v3-turbo (faster-whisper) | 809M | ≈1.6 GB | ≈2–3 GB | 4 GB | 2 GB | Gerçek zamanın çok üstünde [tahmin] | MIT | Türkçe altyazı ve ASR kontrolü (mevcut `small` modelinden daha doğru) |

### 2.6 3B
Hunyuan3D-2 zaten var (WSL). Doku için `hunyuan3d-paint` ağırlıkları eksik; `--low_vram_mode` ile denenebilir. Yeni aday önerilmiyor.

## 3. Bu bilgisayar için en mantıklı seçenekler (öncelik sırası)

| Sıra | Kurulum | Toplam indirme | Gerekçe |
|---|---|---|---|
| 1 | **FFmpeg 7+** | ≈0.2 GB | Kurulu iki Creative Skill de bu olmadan MP4 üretemiyor |
| 2 | **Ollama + Gemma 4 12B Q4_K_M** (`gemma4:12b`) | ≈8 GB | Tamamen VRAM'e sığan en güçlü genel model. Aşama 8.1 doğrulaması bunu bekliyor. Apache-2.0 |
| 3 | **EMA Lightning** | ≈34 MB | Türkçe, hızlı, Apache-2.0, neredeyse sıfır VRAM. Lemo-Opuscar'da eksik olan Türkçe anlatımı karşılar |
| 4 | **Ahenk Cep** | ≈17 MB | Renderer içinde, sunucusuz Türkçe TTS. CC-BY atfı gerekir |
| 5 | **Gemma 4 E4B** | ≈4–5 GB | Yönlendirici ve özetleme için; 12B ile aynı anda VRAM'e sığmaz, sırayla yüklenmeli |
| 6 | **ComfyUI + Z-Image Turbo** | ≈12–25 GB | Apache-2.0, 12 GB'a uygun görsel üretimi |
| 7 | **VoxCPM2 + Ahenk LoRA** | ≈5 GB | Duygulu Türkçe ses; yavaş (RTF > 1). Yalnızca çevrimdışı anlatım için |
| 8 | **ACE-Step 1.5 turbo** | ≈5–10 GB | Düşük VRAM'li yerel müzik |
| 9 | Gemma 4 26B A4B | ≈16 GB | Kalite seviyesi; 64 GB RAM sayesinde uzman boşaltma mümkün |
| 10 | LTX-2.3 GGUF / Wan 2.2 5B | 15–50 GB | 12 GB'ta sınırda, yavaş; önce lisans incelenmeli |
| 11 | MiniMax H3 Image | 38–45 GB | Çalışır ama büyük indirme ve gelir eşikli lisans; en son |

**Önerilmeyenler:** Bu karttaki her Q4+ 31B veya 32B yoğun (dense) model (VRAM'e sığmaz, yavaş). FLUX.2 [dev] ve [klein] 9B (ticari olmayan lisans). Kokoro (Türkçe sesi yok).

## 4. Eşzamanlılık notu
12 GB VRAM aynı anda tek bir büyük model taşır. Örneğin Gemma 4 12B (≈9 GB) ile Z-Image (≈6–8 GB) birlikte sığmaz. Aşama 10'da modelleri yükleyip boşaltan bir zamanlayıcı (VRAM bütçesi) gerekecek (bkz. PHASE10_READINESS).

## Kaynaklar
- Ahenk projesi: https://ozguradmin.github.io/ahenk-turkish-tts/ · https://huggingface.co/ozgurguler/ahenk-tts-tr
- EMA Lightning: https://huggingface.co/canberkkkkkk/ema-lightning
- VoxCPM2: https://huggingface.co/openbmb/VoxCPM2
- MiniMax H3 iş akışları: https://huggingface.co/vyrekai/minimax-h3-image-comfyui-workflows · https://huggingface.co/Comfy-Org/MiniMax-H3-Image
- Gemma 4 bellek tablosu: https://ai.google.dev/gemma/docs/core · GGUF boyutları: https://huggingface.co/unsloth/gemma-4-12b-it-GGUF
- LTX-2.3: https://huggingface.co/Lightricks/LTX-2.3 · https://github.com/Lightricks/LTX-2
- Z-Image Turbo: https://huggingface.co/Tongyi-MAI/Z-Image-Turbo
- 12 GB ile ilgili topluluk kaynakları [blog]: https://www.promptquorum.com/prompt-bites/best-local-llm-coding-12gb-vram · https://insiderllm.com/guides/local-ai-video-generation/ · https://www.nvidia.com/en-sg/geforce/news/rtx-ai-video-generation-guide/ · https://pinggy.io/blog/best_free_open_source_ai_image_generators_to_self_host/ · https://github.com/ACE-Step/ACE-Step-1.5
- Lemo-Opuscar: https://github.com/lemomo-ai/lemo-opuscar · MG-Styles-15: https://github.com/Vincentwei1021/mg-styles-15
