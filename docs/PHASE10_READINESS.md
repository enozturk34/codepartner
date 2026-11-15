# Aşama 10 Hazırlık Raporu (Aşama 10.0: sistem denetimi)

Tarih: 2026-11-15 · Kapsam: yalnızca inceleme. Kod, ortam, model ve ayarlarda değişiklik yok; Aşama 10.1 kodlamasına başlanmadı.

İlgili belgeler: [LOCAL_AI_ENVIRONMENT.md](LOCAL_AI_ENVIRONMENT.md) · [MODEL_INVENTORY.md](MODEL_INVENTORY.md) · [RECOMMENDED_MODEL_INSTALLATIONS.md](RECOMMENDED_MODEL_INSTALLATIONS.md)

## 1. Depo durumu

| Kontrol | Sonuç |
|---|---|
| Dal | `main` (tek dal, ayrı çalışma kopyası yok) |
| Son commit (bu raporun öncesi) | `4623584` 9.7 raporu: gerçek Claude Code görevi abonelik moduyla PASS |
| Aşama 9.x commit'leri | 9.0 `1c2dede` → 9.6 `bde4f67`, rapor `9573967`, 9.7a `631d66f`, 9.7b `9c0ae3f`, 9.7c `06fc094`, sonraki düzeltmeler `75792dd`, `3aff4ea`, `c332450`, `260f2e3`, `8bc0039`, `4623584` |
| Commit'lenmemiş değişiklikler | **Var, başka bir oturuma ait:** hesap kullanım alanı ve abonelik kutusu düzeltmesi sürüyor. Değişen 9 dosya: `src/main/agent/runtime.ts`, `src/main/ipc/register.ts`, `src/main/ipc/schemas.ts`, `src/main/providers/claude-agent.ts`, `src/main/providers/openrouter.ts`, `src/renderer/src/components/agents/AgentsView.tsx`, `UnifiedCost.tsx`, `src/shared/agent-types.ts`, `src/shared/ipc.ts`. Yeni 2 dosya: `src/main/usage/accounts.ts`, `src/renderer/src/components/agents/AccountUsage.tsx`. Bu commit onlara dokunmaz; yalnızca `docs/` altındaki 4 belgeyi içerir |
| Depo olayı (9.7 raporundan) | `.git/refs/heads/main` sıfır baytla dolmuştu, reflog'dan onarıldı, `git fsck` temiz. Sağlıklı bir yedek alışkanlığı önerilir |

## 2. Başarısız ve test edilmemiş kabul kriterleri

### 2.1 FAIL
| Kaynak | Madde | Neden |
|---|---|---|
| 8.1 (`CODEPARTNER_REAL_MODEL_VALIDATION.md`) | LM Studio bağlantısı (`connection`) | LM Studio 0.4.9 açılışta çöküyor, daemon başlamıyor. 2026-11-15 itibarıyla 1234 hâlâ kapalı |

### 2.2 NOT TESTED
| Kaynak | Madde | Bekleyen |
|---|---|---|
| 8.1 | Ollama bağlantısı ve **iki sağlayıcıda da 2–18 numaralı gerçek yerel model testleri**: Türkçe sohbet, TypeScript, hata bulma, React, streaming, araç çağrısı (yerel, uyarlanmış, düz metin), ajan araçları, ajan hata ayıklama, ≥%80 araç başarısı, 6 güvenlik senaryosu | Çalışan bir yerel sunucu ve Gemma 4 12B (Ollama `gemma4:12b`) |
| 9 | Gerçek Ollama ve LM Studio kullanım (token) bildirimi | Yerel sunucu |
| 9 | Gerçek modellerle performans ölçümü (Model Performance Intelligence) | Yerel sunucu ve model |
| 9 | Resmi giriş penceresinin açılması (`claude auth login --console`) | Kullanıcının ekranını rahatsız etmemek için bilinçli olarak denenmedi |
| 9.7 §5 | Gerçek Anthropic API (bağlantı, kullanım, önbellek yazma ve okuma) | `ANTHROPIC_API_KEY` |
| 9.7 §6 | Claude Code'un API anahtarı yolu | `ANTHROPIC_API_KEY` (abonelik yolu PASS) |

### 2.3 BLOCKED (kullanıcı kararı)
| Madde | Not |
|---|---|
| Ticari dağıtımda Anthropic Ticari Koşulları beyanı | Yazılımla doğrulanamaz; beyan olmadan abonelik modu kapalı kalır |

> Aşama 9 raporundaki OpenRouter, prompt önbelleği, gerçek Claude görevi ve paketli E2E maddeleri 9.7'de **PASS (gerçek)** olarak kapandı.

## 3. Çalışan mimari (özet)

| Katman | Durum |
|---|---|
| Electron 45 + electron-vite + React 19 + TS + zustand | Kararlı; 0.2.0 NSIS installer, kurulum, yükseltme ve kaldırma testi PASS |
| Sağlayıcılar (`src/main/providers`) | `openai-compatible` (LM Studio, Ollama, özel), `openrouter`, `claude-agent` (resmi CLI ile MCP köprüsü), `local-providers`, `catalog`, `registry`, `prompt-cache` |
| Ajan çalışma zamanı | AgentRuntime, rol bazlı araç kısıtı, Agent Control Center, kullanım ve maliyet motoru, birleşik maliyet panosu, model yönlendirici (onaysız yerelden buluta geçiş yok) |
| Güvenlik | İzin motoru (Ask, Auto, Bypass; korunan işlemler Bypass'ta da kapalı), Zod ile araç doğrulama, DPAPI anahtar saklama, MCP ve web içeriği güvenilmez sayılır, değişiklik ve komut denetim günlükleri (migration 9) |
| Kalıcılık | `node:sqlite`, migration 1–9 |
| Bilgisayar kullanımı | Windows UIA (C#), PrintWindow ekran görüntüsü, görünmeyen masaüstü test çalıştırıcısı (`npm run isolated`) |
| Test | 18 dosya, 236/236 birim testi; 30/30 E2E; 9/9 yükseltme E2E (9.7 raporu) |

**Henüz olmayan (Aşama 10 için):** görsel, ses, video ve müzik üretici sağlayıcı soyutlaması (şu an yalnızca sohbet ve ajan); ComfyUI istemcisi; yerel Python model süreçlerini (TTS vb.) yöneten bir alt süreç ve sağlık denetimi katmanı; VRAM bütçesi ve model yükleme/boşaltma zamanlayıcısı; üretilen medya için dosya ve izin politikası.

## 4. Ortam hazırlığı

| Gereksinim | Durum | Engel mi? |
|---|---|---|
| GPU, VRAM, RAM, disk | RTX 4070 Ti 12 GB, 64 GB RAM, 860 GB boş | Hayır. 12 GB, büyük modellerde boşaltma ister |
| NVIDIA sürücüsü / CUDA | 621.14 / CUDA 13.5'e kadar | Hayır (CUDA Toolkit gerekmez) |
| Node 24, Git, Python 3.12, uv | Var | Hayır |
| **FFmpeg 7+** | **Yok** | **Evet**: Creative Skills ve her video/ses hattı |
| **Yerel LLM sunucusu** | LM Studio çöküyor, Ollama yok | **Evet**: 8.1 doğrulaması ve yerel kullanım ölçümleri |
| **ComfyUI** | Yok | Görsel ve video işleri için evet |
| PyTorch (Windows) | Yok (yalnızca WSL Hunyuan venv'inde) | VoxCPM2 ve Python tabanlı TTS için evet; EMA Lightning pip ile kendi bağımlılıklarını getirir |
| Lemo-Opuscar ses katmanı | `av` 19.0.2 kurulu ama `av<19` isteniyor; kokoro-onnx yok | Orta: ASR kontrolü büyük olasılıkla bozuk (çalıştırılmadı) |
| Türkçe TTS | Hiçbiri kurulu değil | Türkçe anlatım için evet |

## 5. Özet: mevcut, eksik, önerilen

**Mevcut:**
- Gemma 4 31B topluluk ince ayarı (Q4_K_S, 16.5 GB, 12 GB'a sığmaz) ve görüntü projektörü
- nomic-embed-text-v1.5
- faster-whisper-small
- Hunyuan3D-2 şekil modeli (WSL)
- vocos, BRIA RMBG, Piper İngilizce sesleri (WSL)
- Lemo-Opuscar (MIT, eklenti kurulu, 66 stil)
- MG-Styles-15 (MIT, skill kurulu, 15 stil)
- Blender 5.2 ve blender-mcp

**Eksik (istenenlerden):**
- Resmi Gemma 4 E4B, 12B ve 26B
- EMA Lightning
- Ahenk Cep
- VoxCPM2
- Ahenk TTS LoRA
- ComfyUI ve tüm görsel modelleri
- Tüm video modelleri (LTX-2.3 izleri var, ağırlık yok)
- Müzik üretim modelleri
- Ollama
- FFmpeg

**Bu bilgisayar için en mantıklı ilk adımlar** (kullanıcı onayıyla, ayrı adımlarda):
1. FFmpeg 7+
2. Ollama ve Gemma 4 12B Q4_K_M (≈7 GB): 8.1 doğrulamasını kapatır
3. EMA Lightning (≈34 MB) ve Ahenk Cep (≈17 MB): Türkçe ses
4. ComfyUI ve Z-Image Turbo: Apache-2.0 görsel üretimi
5. Duygulu ses için VoxCPM2 ve Ahenk LoRA; müzik için ACE-Step 1.5 turbo
6. Ağır ve lisansı dikkat isteyenler en sonda: LTX-2.3, MiniMax H3 Image

Ayrıntılar ve boyutlar için RECOMMENDED_MODEL_INSTALLATIONS.md'ye bakın.

## 6. Aşama 10.1'e geçmeden önce kullanıcı kararları
1. LM Studio onarılsın mı, yoksa Ollama mı kurulsun (ya da ikisi birden)?
2. FFmpeg kurulumu (winget veya taşınabilir derleme) onayı.
3. Hangi model gruplarının indirileceği ve hangi diske (öneri: C:, en hızlı NVMe).
4. CC-BY-4.0 (Ahenk) atıf gereksinimini ürün içinde nasıl göstereceğimiz.
5. Lemo-Opuscar `.venv` içindeki `av` sürümünün düzeltilmesi: kullanıcı ortamı olduğu için onay gerekir.
