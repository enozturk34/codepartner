# Yerel AI Ortamı (Aşama 10.0 envanteri)

Tarih: 2026-11-15 · Yöntem: yalnızca okuma (WMI/CIM sorguları, `nvidia-smi`, sürüm komutları, dosya sistemi taraması, WSL içinde salt okunur komutlar). Hiçbir şey indirilmedi, kurulmadı, durdurulmadı veya değiştirilmedi.

## 1. Donanım

| Bileşen | Değer | Kaynak |
|---|---|---|
| CPU | Intel Core i7-13700K: 16 çekirdek (8P + 8E), 24 iş parçacığı | `Win32_Processor` |
| GPU | NVIDIA GeForce RTX 4070 Ti, compute capability 8.9 (Ada), güç sınırı 285 W | `nvidia-smi` |
| VRAM | 12 282 MiB (≈12 GB). Masaüstü ve uygulamalar boştayken ≈1.4 GB kullanıyor; modellere ≈10.5 GB kalır | `nvidia-smi` |
| RAM | 63.7 GB: 4 × 16 GB DDR5-5600 (2 × Corsair, 2 × ADATA, karışık takım) | `Win32_PhysicalMemory` |
| Disk C: | Kingston KC3000 2 TB NVMe: **859.7 GB boş** / 1906.7 GB | `Win32_LogicalDisk` |
| Disk D: | MLD M300 500 GB NVMe: 226 GB boş / 465.8 GB | |
| Disk E: | Toshiba TR150 240 GB SATA SSD: 189 GB boş / 223.5 GB | |
| İşletim sistemi | Windows 11 Pro 10.0.26300 | |

> `Win32_VideoController.AdapterRAM` 4 GB gösterir. Bu, 32 bitlik alanın bilinen sınırıdır; doğru değer `nvidia-smi`'deki 12 GB'tır.

## 2. Sürücü ve hesaplama yığını

| Öğe | Durum |
|---|---|
| NVIDIA sürücüsü | 621.14 (Windows sürüm numarası 32.0.16.2114) |
| CUDA (sürücü) | Sürücü CUDA 13.5'e kadar destekliyor (`CUDA UMD Version: 13.5`) |
| CUDA Toolkit (`nvcc`) | **Yok.** `CUDA_PATH` tanımlı değil. PyTorch tekerlekleri CUDA çalışma zamanını kendisi getirdiği için çıkarım (inference) için gerekmez; yalnızca CUDA kodu derleyen bileşenler (ör. bazı özel ComfyUI düğümleri) ister |
| WSL2 GPU | Ubuntu içinden `nvidia-smi` aynı GPU'yu ve sürücüyü görüyor |

## 3. Yazılım

| Öğe | Durum |
|---|---|
| Python (Windows) | 3.12.10 (`py -0p` varsayılanı). Sistem pip'inde yalnızca numpy 2.5.4 ve pillow 13.0.0 var; **torch yok**. uv'nin yönettiği CPython 3.14.3 de kurulu. Microsoft Store `python.exe` kısayolu PATH'te ama kurulu bir yorumlayıcıya karşılık gelmiyor |
| uv | `~/.local/bin/uv.exe`. Kurulu araç: `blender-mcp` v1.0.2 |
| conda/mamba | Yok |
| Node.js | v24.22.1, npm 11.19.1 |
| Git | 2.54.0 |
| **FFmpeg** | **9.0.2 (gyan.dev full build)**: 2026-11-15'te kullanıcı onayıyla `winget install Gyan.FFmpeg` (kullanıcı kapsamı) ile kuruldu. Kullanıcı PATH'ine eklendi; yeni açılan terminallerde geçerli. libx264, h264_nvenc, aac ve libopus kodlayıcıları var. Denetim anında yalnızca başka uygulamaların içindeki kopyalar vardı (Playwright, SteelSeries GG, imageio_ffmpeg) |
| Blender | 5.2 (`C:\Program Files\Blender Foundation\Blender 5.2`). `blender-mcp` uv aracı kurulu |
| Docker Desktop | Kurulu (`C:\Program Files\Docker`), `docker-desktop` WSL dağıtımı **durmuş**; dokunulmadı |
| WSL2 | Ubuntu çalışıyor (çekirdek 5.15.153.1), Python 3.12.3, kök sanal diskte 698 GB boş. WSL'de FFmpeg ve Ollama da yok |

## 4. Kurulu AI sistemleri

| Sistem | Durum | Ayrıntı |
|---|---|---|
| **LM Studio** | Kurulu, **çalışmıyor** | Uygulama 0.4.9 (`%LOCALAPPDATA%\Programs\LM Studio`). Model klasörü `~/.lmstudio/models`. 1234 numaralı portu dinleyen yok. Aşama 8.1'de daemon başlamamış, uygulama açılışta çökmüştü (`CODEPARTNER_REAL_MODEL_VALIDATION.md` §4). Bu denetimde başlatma denenmedi |
| **Ollama** | **0.40.16 kuruldu** (2026-11-15, kullanıcı onayıyla) | `winget install Ollama.Ollama`, kullanıcı kapsamı, `%LOCALAPPDATA%\Programs\Ollama`, görünmeyen masaüstünde kuruldu. Model: `gemma4:12b`. Sunucu elle, gizli pencerede ve yalnızca o süreç için `OLLAMA_CONTEXT_LENGTH=32768` ile başlatıldı. Başlangıç kısayolu yok, yani oturum açılınca kendiliğinden başlamaz. Denetim anında kurulu değildi |
| **ComfyUI** | **Kurulu değil** | Windows, D:, E: ve WSL taramasında ComfyUI klasörü, kurulumu ya da 8188 portu bulunamadı |
| **PyTorch** | Yalnızca proje ortamlarında | WSL `~/ai/Hunyuan3D-2/.venv`: torch 2.6.0+cu124, torchvision 0.21.0, diffusers 0.32.2, transformers 4.48.3. Windows uv önbelleğinde torch 2.13.0+cu132 tekerleği var, ama bunu kullanan ortam artık yok (§6) |
| **Hunyuan3D-2** (WSL) | Kurulu, ağırlıklar indirilmiş | `~/ai/Hunyuan3D-2` (git `f8db630`, 2025-10-28) ve WSL'de HF önbelleği 9.6 GB (§ model envanteri) |
| **faster-whisper** | Kurulu | `lemo-opuscar/.venv` içinde faster-whisper 1.2.1 ve ctranslate2 4.8.5. Model: `Systran/faster-whisper-small` (0.45 GB, Windows HF önbelleği) |
| **rembg** (WSL) | Model indirilmiş | `~/.rembg/models/bria-rmbg/bria-rmbg.onnx` |
| **Piper ses modelleri** (WSL) | Var | `~/codes/kuvik/data/wake-training/voices/en_US-*.onnx` (6 İngilizce ses, uyandırma kelimesi eğitimi için). Türkçe ses yok |
| Docker içindeki AI imajları | **Bilinmiyor** | Docker durmuş olduğu için imaj listesi alınamadı. Başlatmak denetimin kurallarına aykırı |

## 5. Creative Skills

| | Lemo-Opuscar | MG-Styles-15 |
|---|---|---|
| Konum | `C:\Users\oztur\lemo-opuscar` (git clone, partial `blob:none`) | `C:\Users\oztur\mg-styles-15` (git clone) |
| Kaynak | github.com/lemomo-ai/lemo-opuscar | github.com/Vincentwei1021/mg-styles-15 |
| Sürüm | `package.json` 0.1.0, commit `bebbbe1` (2026-11-01) | Sürüm etiketi yok, commit `49052d8` (2026-10-05) |
| Claude Code eklentisi | **Kurulu**: `lemo-opuscar@lemolab`, kullanıcı kapsamı, `bebbbe1aa92a`, kurulum 2026-11-02 | **Kurulu (skill)**: `~/.claude/skills/mg-styles/SKILL.md`, yerel kopyayı gösteriyor |
| Lisans | MIT (© 2026 LemoLab) | MIT (© 2026 Vincentwei1021) |
| İçerik | `styles/` altında 66 stil (+ README ve `_template`) | `prompts/` altında 15 stil istemi, `demos/`, `harness/render.mjs` |
| Node bağımlılıkları | playwright-core ^1.63.0, three ^0.170.0 (`node_modules` kurulu) | d3 7.9.0, opentype.js 2.0.0, puppeteer-core 25.12.0, simplex-noise 4.0.3, three 0.186.1, topojson-client 3.1.0 (`node_modules` kurulu) |
| Python ortamı | `.venv` (3.12.10). Çekirdek katman kurulu (numpy, scipy, soundfile…). Ses katmanından faster-whisper ve onnxruntime var; **kokoro-onnx ve edge-tts yok** | `.venv` (git'e eklenmemiş). Müzik katmanı kurulu (librosa, numba, pedalboard). Varlık hazırlama paketleri **yok**: rembg, opencv-python, scikit-image |
| **Sorunlar** | 1) ~~FFmpeg 7+ yok~~ **giderildi: FFmpeg 9.0.2 kuruldu** (`core/render/video.mjs` ve `mux.sh` kullanıyor; `setup.sh` bunu eksik bildirir). 2) **`av` 19.0.2 kurulu, ama `requirements-voice.txt` `av<19` istiyor**: av 19, faster-whisper 1.2'nin dosya açarken verdiği bir seçeneği kaldırdı. `asr_check.py` büyük olasılıkla `TypeError` verir (çalıştırılmadı). 3) Kokoro yalnızca İngilizce ve Çince; Türkçe anlatım için yerel seçenek yok | 1) ~~FFmpeg yok~~ **giderildi** (`harness/render.mjs` ve `lib/audio/mgaudio/master.py` kullanıyor). 2) `package-lock.json` ve `.venv` git'te takip edilmiyor (zararsız) |

## 6. Önceki deneme izleri

- **LTX-2:** uv önbelleğinde `ltx_core`, `ltx_pipelines` ve `ltx_trainer` 1.5.0 için düzenlenebilir kurulum izleri var. Bunlar artık var olmayan `C:\Users\oztur\Desktop\lighttricks\LTX-2` klasörünü gösteriyor. Windows HF önbelleğinde `Lightricks/LTX-2.3` yalnızca `refs/main` olarak duruyor, ağırlık yok. WSL'de `~/codes/Lightricks/KURULUM_PLANI.md` var. Sonuç: LTX-2 denemesi kaldırılmış, ağırlıklar hiç inmemiş ya da silinmiş.
- **Gemma 3:** Windows HF önbelleğinde `google/gemma-3-12b-it-qat-q4_0-unquantized` yalnızca başvuru (ref) olarak duruyor, dosya yok (0 GB). Büyük olasılıkla izin verilmemiş (gated) bir indirmenin kalıntısı.
- **LM Studio → OpenCode:** WSL'deki `~/sync-lmstudio.sh`, LM Studio'ya yerel ağdan (`192.168.1.2:1234`) bağlanıyor. LM Studio bir zamanlar "Serve on Local Network" ayarıyla çalışıyordu.

## 7. Bellek bütçesi (planlama)

| Kaynak | Kullanılabilir | Not |
|---|---|---|
| VRAM | ≈10.5 GB | Masaüstü ≈1.4 GB tutuyor. Oyun açıkken (VALORANT) bu daha da azalır |
| RAM | ≈55 GB | Katman ya da MoE uzmanı boşaltma (offload) için bol |
| Disk | C: ≈860 GB | Model klasörlerinin C: üzerinde olması önerilir (en hızlı NVMe) |
| Bellek bant genişliği | GPU ≈504 GB/s, DDR5-5600 çift kanal ≈90 GB/s | VRAM'e sığmayan modellerde hız 5–10 kat düşer |
