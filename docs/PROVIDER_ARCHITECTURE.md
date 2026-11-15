# CodePartner — LLM Sağlayıcı Mimarisi

> **Uygulama durumu (Aşama 5):** `src/main/providers/` — `registry.ts` (ProviderRegistry), `catalog.ts` (durum + OpenRouter katalog önbelleği), `openrouter.ts`, `local-providers.ts`, `openai-compatible.ts` (SSE + akışsız yedek). Aşağıdaki arayüz tasarım niyetidir; gerçek tipler `src/shared/types.ts` içindedir.

## 1. Soyutlama
```ts
interface LLMProvider {
  readonly id: string;
  readonly kind: 'ollama' | 'lmstudio' | 'openrouter' | 'custom';
  readonly locality: 'local' | 'cloud';
  testConnection(signal?: AbortSignal): Promise<ConnectionResult>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  chat(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent>;
}

interface ModelInfo {
  id: string; displayName: string;
  capabilities: {
    text: boolean; tools: Capability; streaming: Capability; vision: Capability;
    reasoning: Capability; contextLength?: number; maxOutputTokens?: number;
  };
  sizeBytes?: number; quantization?: string; pricing?: { prompt: number; completion: number }; // USD / token
}
type Capability = 'yes' | 'no' | 'unknown';   // asla varsayılmaz

type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_call'; id: string; name: string; argsJson: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number; costUsd?: number }
  | { type: 'done'; finishReason: string }
  | { type: 'error'; message: string };
```
Tüm sağlayıcılar ortak bir `OpenAICompatibleClient` (SSE `chat/completions` streaming) üzerine kurulur; sağlayıcıya özgü kısımlar yalnızca model listeleme ve yetenek tespitidir.

## 2. Sağlayıcılar
### Ollama (yerel)
- Yerel API: `http://localhost:11434` — `GET /api/version` (bağlantı), `GET /api/tags` (kurulu modeller), `POST /api/show` (yetenekler: `capabilities` alanı → `tools`, `vision`, `thinking`; `model_info.*.context_length`), `POST /api/pull` (stream ilerleme), `DELETE /api/delete`, `GET /api/ps` (yüklü modeller).
- Sohbet: `http://localhost:11434/v1/chat/completions` (OpenAI uyumlu).
- Model indirme öncesi boyut: Ollama kütüphane manifest'inden katman boyutları toplanır; tahmin gösterilir ve **kullanıcı onayı olmadan indirme başlamaz**.

### Gemma 4
- Hedef varyantlar: `gemma4:12b` (öncelikli), `gemma4:e4b`, `gemma4:26b-a4b` (Ollama etiketleri çalışma anında `/api/tags` ve kütüphaneden doğrulanır; listede olmayan model gösterilmez).
- "14B" adlı bir varyanta sabitlenmez.
- Kuantizasyon (`q4_K_M`, `q8_0` …) etiket üzerinden seçilir.

### LM Studio (yerel)
- `http://localhost:1234/v1` — `GET /models`; varsa `GET /api/v0/models` (yerel REST: `type`, `max_context_length`, `capabilities` alanları).

### OpenRouter (bulut, Aşama 5)
- `https://openrouter.ai/api/v1` — `GET /models` (dinamik katalog: `pricing`, `context_length`, `architecture.input_modalities`, `supported_parameters` → `tools`), `GET /key` (anahtar testi).
- Ücretsiz filtre: `pricing.prompt == 0 && pricing.completion == 0` veya `:free` son eki; `openrouter/free` yönlendirmesi desteklenir.
- Maliyet: `usage` olayından token × fiyat.
- Başlıklar: `Authorization: Bearer <safeStorage'dan>`, `X-Title: CodePartner`.

### Özel OpenAI uyumlu
- Alanlar: ad, base URL, API anahtarı (şifreli), model ID, context window, tools/vision/streaming bayrakları (kullanıcı beyanı + bağlantı testiyle doğrulama).

## 3. Yetenek tespiti
Öncelik: sağlayıcı API'si (`/api/show`, OpenRouter `supported_parameters`) → kullanıcı beyanı → `unknown`. `unknown` yetenek "yok" gibi ele alınır ama UI'da "doğrulanmadı" olarak gösterilir.

## 4. Tool calling desteklenmezse
Metin protokol adaptörü: sistem promptunda katı JSON blok formatı (```` ```tool_call {json} ``` ````) tanımlanır; yanıttan yalnızca tam olarak bu blok ayrıştırılır, Zod ile doğrulanır, Permission Engine'den geçer. Serbest metin asla komut olarak çalıştırılmaz.

## 5. Gizlilik kuralları
- Aktif oturumun modeli yerelse, buluta geçiş için açık onay diyaloğu (otomatik fallback yok).
- Sağlayıcı yanıt hataları loglanırken istek başlıkları maskeleme filtresinden geçer.

## 6. Kullanım, maliyet ve önbellek (Aşama 9)
- `streamChat` kullanım olayı: `prompt_tokens`, `completion_tokens`, `total_tokens`, `cost`, `prompt_tokens_details.cached_tokens` / `cache_write_tokens`, `completion_tokens_details.reasoning_tokens`, yanıt `id` (generation id). Token bildirilmezse olay üretilmez → kayıt `unavailable`.
- OpenRouter fiyatları `/models` yanıtından (`prompt`, `completion`; varsa `input_cache_read`, `input_cache_write`, `internal_reasoning`) alınır; `-1` değişken fiyattır. Her kullanım kaydı fiyat anlık görüntüsüne bağlanır.
- Prompt önbelleği (`src/main/providers/prompt-cache.ts`): Anthropic top-level `cache_control` (5 dk / `ttl: '1h'`), Gemini/Qwen sistem kırılma noktası, OpenAI vb. parametresiz; OpenRouter'da `session_id` ile yapışkan yönlendirme.
- Claude Agent (`src/main/providers/claude-agent.ts`): resmi Claude Code CLI headless (`--bare -p --output-format stream-json --verbose`), yalnızca API anahtarı; alt ajan arka ucu olarak rol başına seçilir.
