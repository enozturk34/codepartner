# Yerel Model Envanteri (Aşama 10.0)

Tarih: 2026-11-15

## Yöntem
- Windows taraması: `%USERPROFILE%`, `D:\`, `E:\`, `C:\SourceAssets`, `C:\Temp`, `C:\tmp`. Uzantılar: `.gguf`, `.safetensors`, `.ckpt`, `.pth`, `.pt`, `.bin`, `.onnx`, `.sft`. 50 MB'tan büyük dosyalar listelendi.
- Ada göre arama: voxcpm, ahenk, comfy, lightning, whisper, lora, kokoro, piper, xtts, f5-tts, musicgen, ace-step, wan, ltx, hunyuan, flux, sdxl, minimax.
- WSL Ubuntu taraması: kök dosya sistemi (`/proc`, `/sys`, `/mnt` hariç), aynı uzantılar, 50 MB'tan büyük.
- HF önbellekleri `snapshots` üzerinden okundu. WSL'de sembolik bağlantılar izlenerek okundu, böylece gerçek blob boyutu görüldü.
- Model adları dosya adından değil, **GGUF başlık meta verisinden** (`general.*`) ya da HF repo kimliğinden doğrulandı.
- Ollama, LM Studio ve ComfyUI sunucuları çalışmadığı için API'den model listesi alınamadı. Envanter dosya sistemine dayanıyor.

## 1. Mevcut modeller

| # | Model (doğrulanmış ad) | Tür | Konum | Boyut | Doğrulama | Lisans | Bu GPU'da durum |
|---|---|---|---|---|---|---|---|
| 1 | **Gemma 4 31B, topluluk ince ayarı.** GGUF: `general.name = "Gemma 4 31B It M Fine Tune HERE Thinking"`, mimari `gemma4`, 60 blok, bağlam 262 144, `file_type 14` = Q4_K_S. Klasör: `DavidAU/gemma-4-31B-it-Mystery-Fine-Tune-HERETIC-UNCENSORED-Thinking-Instruct-GGUF` | Metin LLM (sansürsüz, "thinking" ince ayarı) | `~/.lmstudio/models/DavidAU/…` | 16.54 GB | GGUF başlığı | Temel model Gemma 4 (Apache-2.0, mmproj meta verisinden). İnce ayarın lisans kartı yerelde yok | **VRAM'e sığmaz** (16.5 GB > ≈10.5 GB). Kısmi GPU katmanıyla çalışır, tahmini hız düşük (§4) |
| 2 | **Gemma 4 31B görüntü projektörü.** `mmproj-F32.gguf`: `general.name = "Gemma-4-31B-It"`, `clip.vision.projector_type = gemma4v`, Unsloth nicemlemesi, temel `google/gemma-4-31B-it` | Görüntü kodlayıcı (multimodal) | aynı klasör | 2.14 GB | GGUF başlığı | `apache-2.0` (meta veri) | #1 ile birlikte kullanılır |
| 3 | **nomic-embed-text-v1.5** Q4_K_M | Gömme (embedding), 768 boyut, bağlam 2048 | `~/.lmstudio/.internal/bundled-models/nomic-ai/…` | 0.08 GB | GGUF başlığı | Apache-2.0 | LM Studio ile gelen; küçük |
| 4 | **Systran/faster-whisper-small** (CTranslate2) | Konuşma tanıma (ASR), Türkçe dahil çok dilli | `~/.cache/huggingface/hub` | 0.45 GB | HF repo kimliği | MIT | Rahat çalışır (Lemo-Opuscar `asr_check.py` için) |
| 5 | **tencent/Hunyuan3D-2**: `hunyuan3d-dit-v2-0` (`model.safetensors`, `model.fp16.safetensors` ve `.ckpt` kopyaları) | Görüntüden 3B model | WSL `~/.cache/huggingface/hub` | Dosyalar 4.59'ar GB; blob toplamı ≈9.2 GB | HF repo kimliği, snapshot `9cd649b` | Tencent Hunyuan 3D 2.0 Community License (AB, Birleşik Krallık ve Güney Kore hariç; Türkiye kapsam içinde) | Kod ve venv WSL `~/ai/Hunyuan3D-2` (torch 2.6 cu124). Şekil modeli 12 GB'a sığar (çalıştırılmadı) |
| 6 | **charactr/vocos-mel-24khz** | Ses vokoderi | WSL HF önbelleği | 0.05 GB | HF repo kimliği | MIT | Bir TTS denemesinin kalıntısı, tek başına kullanılmaz |
| 7 | **BRIA RMBG** (`bria-rmbg.onnx`) | Arka plan kaldırma | WSL `~/.rembg/models` | >50 MB | Dosya yolu (rembg) | BRIA RMBG lisansı ticari kullanımı kısıtlar (dağıtımdan önce kontrol edilmeli) | Rahat çalışır |
| 9 | **Gemma 4 12B it**: `gemma4:12b`, digest `6114515d63c1`, Q4_K_M, 11.9B. Yetenekler: completion, vision, audio, tools, thinking. Bağlam 262 144 (çalışma zamanında 32 768) | Metin LLM (resmi) | Ollama model deposu (`~/.ollama/models`) | 8.0 GB | Ollama `/api/show` | Apache-2.0 (Gemma 4) | **2026-11-15'te kullanıcı onayıyla indirildi.** Gerçek doğrulama: 15 PASS / 0 FAIL / 3 NOT TESTED (CODEPARTNER_REAL_MODEL_VALIDATION.md) |
| 8 | **Piper İngilizce sesleri** (kristin, bryce, ljspeech, john, norman, libritts-high) | TTS (İngilizce) | WSL `~/codes/kuvik/data/wake-training/voices` | her biri >50 MB | Dosya adları | Ses başına değişir | Uyandırma kelimesi eğitim verisi; Türkçe değil |

## 2. İstenen modellerin durumu

| İstenen | Durum | Kanıt |
|---|---|---|
| Gemma modelleri | **Kısmen** (güncelleme: resmi Gemma 4 12B, Ollama `gemma4:12b`, 2026-11-15'te eklendi). Denetim anında: Yalnızca #1 ve #2 (31B topluluk ince ayarı, 12 GB VRAM'e sığmaz). Resmi Gemma 4 E4B, 12B ve 26B A4B **yok**. Gemma 3 12B QAT yalnızca boş HF referansı olarak duruyor | GGUF başlığı; HF önbelleğinde `models--google--gemma-3-12b-it-qat-q4_0-unquantized` 0 GB |
| EMA Lightning | **Yok** | `ema.pt` ve `decoder.pt` yok; `ema_lightning` paketi hiçbir ortamda yok |
| Ahenk Cep (`ozgurguler/ahenk-cep-tr`) | **Yok** | Ad ve dosya araması sonuçsuz |
| VoxCPM2 (`openbmb/VoxCPM2`) | **Yok** | HF önbelleklerinde ve WSL'de yok; `voxcpm` paketi yok |
| Ahenk Türkçe TTS LoRA (`ozgurguler/ahenk-tts-tr`) | **Yok** | `lora_weights.safetensors` (138 MB) bulunamadı |
| ComfyUI görsel modelleri | **Yok** | ComfyUI kurulu değil; SD, SDXL, FLUX, Z-Image ağırlığı yok |
| Video modelleri | **Yok** | LTX-2.3 yalnızca boş HF referansı ve silinmiş repo izi (bkz. LOCAL_AI_ENVIRONMENT §6). Wan ve Hunyuan Video yok |
| Müzik ve ses üretim modelleri | **Yok** (üretici model yok) | ACE-Step, MusicGen, Stable Audio yok. `transformers` önbelleğinde yalnızca musicgen *kodu* var, ağırlığı yok. Lemo-Opuscar ve MG-Styles müziği kodla (sentez/örnekleyici) üretir, model kullanmaz |

## 3. Çalışma zamanı ve sunucular

| Motor | Model kaynağı | Çalışıyor mu |
|---|---|---|
| LM Studio 0.4.9 | `~/.lmstudio/models` (#1–#3) | Hayır. 1234 kapalı; 8.1'de açılışta çöktü |
| Ollama 0.40.16 (2026-11-15'te kuruldu) | `gemma4:12b` (#9) | Evet (elle başlatıldı, 11434) |
| ComfyUI | — | Kurulu değil |
| Hunyuan3D-2 `api_server.py` / `gradio_app.py` (WSL) | #5 | Hayır (çalışan süreç ve dinlenen port yok) |

## 4. Mevcut modellerin bu makinedeki beklenen davranışı (tahmin, ölçülmedi)

| Model | Beklenen | Gerekçe |
|---|---|---|
| Gemma 4 31B Q4_K_S (16.5 GB) | ≈3–7 token/sn, uzun bağlamda daha yavaş | Yaklaşık 60 katmandan ≈35'i GPU'ya sığar, kalanı DDR5'te (≈90 GB/s) çalışır. Resmi tablo 31B Q4_0 için 17.5 GB veriyor; KV önbelleği bunun üstüne eklenir |
| nomic-embed-text-v1.5 | Anlık | 80 MB |
| faster-whisper-small | Gerçek zamanın çok üstünde (GPU); CPU'da da kullanılabilir | 244M parametre |
| Hunyuan3D-2 DiT (fp16) | Şekil üretimi 12 GB'a sığar. Doku modeli (`hunyuan3d-paint`) önbellekte yok; doku üretimi için ayrıca indirme gerekir ve `--low_vram_mode` ister | Yerel README: "6 GB VRAM for shape generation and 16 GB for shape and texture" (çalıştırılmadı) |

## 5. Uyarılar
- **#1 sansürsüz bir topluluk ince ayarı.** CodePartner'ın ajan rolünde (araç çağrısı, güvenlik senaryoları) resmi talimat modelinin yerine geçmez; Aşama 8.1 doğrulaması için resmi Gemma 4 modeli gerekir.
- Toplam yerel model ağırlığı: Windows ≈19.2 GB, WSL ≈9.3 GB (Piper ve RMBG dahil değil).
- Hiçbir model silinmedi, taşınmadı ya da yüklenmedi.
