# CodePartner — Veritabanı Şeması

- Motor: `node:sqlite` (`DatabaseSync`), dosya: `%APPDATA%/CodePartner/codepartner.db`
- `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;`
- Sürümleme: `PRAGMA user_version` + `src/main/persistence/migrations.ts` içinde sıralı migration listesi. Her migration tek transaction.
- Kimlikler: `TEXT` (crypto.randomUUID). Zaman: `INTEGER` (epoch ms).
- Bozulma: açılışta `PRAGMA quick_check`; başarısızsa dosya `codepartner.corrupt-<ts>.db` olarak taşınır, yeni DB oluşturulur, kullanıcı bilgilendirilir.

## Migration 1 (Aşama 1)
```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,         -- realpath
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_opened_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  provider_id TEXT,
  model_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_project ON sessions(project_id, updated_at DESC);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content TEXT NOT NULL,
  meta TEXT,                           -- JSON: model, token kullanımı, ekler
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_messages_session ON messages(session_id, created_at);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL                  -- JSON
);

CREATE TABLE secrets (
  name TEXT PRIMARY KEY,
  cipher TEXT NOT NULL,                -- base64(safeStorage.encryptString)
  updated_at INTEGER NOT NULL
);
```

## Migration 2 (Aşama 3 — uygulandı)
Araç sonuçları ayrı tablo yerine `tool_calls` satırında tutulur (1:1 ilişki olduğu için).
```sql
CREATE TABLE tool_calls (
  id TEXT PRIMARY KEY,                -- sağlayıcının verdiği çağrı kimliği
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  tool TEXT NOT NULL, args TEXT NOT NULL,
  status TEXT NOT NULL,               -- pending_approval|running|done|error|denied|cancelled
  decision TEXT,                      -- allow|allow_session|deny|auto-deny
  output TEXT, is_error INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER,
  created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE TABLE file_changes (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,   -- editörden kayıtta NULL
  tool_call_id TEXT REFERENCES tool_calls(id) ON DELETE SET NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL, new_path TEXT,
  op TEXT NOT NULL CHECK (op IN ('create','modify','delete','rename')),
  before_text TEXT, after_text TEXT,  -- 2 MB üstü içerik kaydedilmez (NULL)
  created_at INTEGER NOT NULL
);
```
Ajan mesajları `messages` tablosunda: asistan adımları `meta.toolCalls`, araç sonuçları `role='tool'` + `meta.toolCallId`.

## Migration 3 (Aşama 4 — uygulandı)
```sql
ALTER TABLE sessions ADD COLUMN permission_mode TEXT;   -- ask|auto|bypass|NULL (varsayılan)
ALTER TABLE projects ADD COLUMN settings TEXT;          -- JSON: defaultMode, autoCheckpoint, deniedPaths
ALTER TABLE file_changes ADD COLUMN before_blob TEXT;   -- ikili dosya yedeğinin yolu (userData/backups)
ALTER TABLE file_changes ADD COLUMN reverted_at INTEGER;
CREATE TABLE permission_rules (id, scope global|project|session, scope_id, tool, pattern, effect allow|deny|ask, created_at);
CREATE TABLE checkpoints (id, project_id, session_id, kind 'git', ref, label, created_at);
```
Genel izin ayarları (`defaultMode`, `allowedDirs`, `deniedDirs`) `app_settings` içindeki `settings.permissions` alanındadır.

## Migration 4 (Aşama 5 — uygulandı)
```sql
CREATE TABLE model_providers (
  id TEXT PRIMARY KEY,              -- custom:<uuid>
  kind TEXT NOT NULL CHECK (kind IN ('custom')),
  name TEXT NOT NULL, base_url TEXT NOT NULL,
  locality TEXT NOT NULL CHECK (locality IN ('local','cloud')),
  enabled INTEGER NOT NULL DEFAULT 1,
  config TEXT NOT NULL,             -- JSON: { models: [{ id, contextWindow, tools, vision, streaming }] }
  created_at INTEGER NOT NULL
);
```
API anahtarları `secrets` tablosunda `provider:<id>` adıyla (ör. `provider:openrouter`) DPAPI ile şifreli tutulur. OpenRouter katalog önbelleği `app_settings` içinde `cache:openrouter-models` anahtarındadır. Yerel/OpenRouter uç noktaları ve son kullanılan modeller `settings` içindedir.

## Migration 5 (Aşama 7)
```sql
ALTER TABLE sessions ADD COLUMN parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE;  -- alt ajan oturumu
ALTER TABLE sessions ADD COLUMN agent_role TEXT;                                            -- research|code|test|review
ALTER TABLE tool_calls ADD COLUMN parent_id TEXT;          -- alt ajanın çağrısıysa ana spawn_subagent çağrısı
ALTER TABLE tool_calls ADD COLUMN agent_role TEXT;
ALTER TABLE tool_calls ADD COLUMN child_session_id TEXT;   -- spawn_subagent → alt oturum
CREATE TABLE project_memory (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                               -- fact|summary|instruction
  content TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE mcp_servers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  transport TEXT NOT NULL,                          -- stdio|http
  enabled INTEGER NOT NULL DEFAULT 1,
  config TEXT NOT NULL,                             -- JSON: command/args/cwd veya url (sırlar hariç)
  created_at INTEGER NOT NULL
);
```
Oturum listesi yalnızca `parent_id IS NULL` olanları gösterir. Bağlam sıkıştırma özeti `messages` tablosunda `role='system'` ve `meta.summary = { upTo, messageCount }` olarak saklanır. MCP sırları (ortam değişkenleri, HTTP başlıkları) `secrets` tablosunda `mcp:<id>:secrets` adıyla şifreli tutulur.

## Migration 6 (Aşama 9.0 — Ajan Yönetim Merkezi, kullanım, maliyet, bütçe)
```sql
CREATE TABLE agents (                -- her ana ajan görevi ve alt ajan bir kayıt
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL,
  root_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,  -- kullanıcıya görünen oturum
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,       -- ajanın geçmişi (alt ajanda alt oturum)
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  parent_agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,             -- hiyerarşi
  tool_call_id TEXT,                 -- alt ajanı başlatan spawn_subagent çağrısı
  name TEXT, role TEXT,              -- main|research|code|test|review
  task TEXT, instruction TEXT,       -- görev ve ana ajandan gelen ek talimat
  category TEXT,                     -- 9.1 görev kategorisi (belirlenemezse NULL)
  status TEXT CHECK (status IN ('queued','planning','running','waiting_tool','waiting_approval','paused','completed','failed','cancelled')),
  provider_id TEXT, model_id TEXT, backend TEXT DEFAULT 'native',
  steps INTEGER, tool_call_count INTEGER, files_read TEXT, files_changed TEXT,  -- JSON dizileri
  last_action TEXT, current_action TEXT, error TEXT,
  retry_of TEXT REFERENCES agents(id) ON DELETE SET NULL,
  created_at INTEGER, started_at INTEGER, finished_at INTEGER
);
CREATE TABLE agent_events (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
  type TEXT,                         -- AgentCreated, TaskAssigned, PlanningStarted, ToolCallStarted/Completed, FileRead, FileChanged,
                                     -- TerminalCommandStarted/Completed, WaitingForApproval, AgentPaused/Resumed/Completed/Failed/Cancelled,
                                     -- UsageRecorded, BudgetWarning, BudgetExceeded
  data TEXT, created_at INTEGER);
ALTER TABLE tool_calls ADD COLUMN agent_id TEXT;   -- çağrıyı yapan ajan
CREATE TABLE model_pricing (         -- fiyat anlık görüntüsü; fiyat değişince yeni satır (geçmiş maliyetler eski fiyatla kalır)
  id TEXT PRIMARY KEY, provider_id TEXT, model_id TEXT,
  prompt REAL, completion REAL, cache_read REAL, cache_write REAL, reasoning REAL,   -- USD/token, bilinmiyorsa NULL
  currency TEXT DEFAULT 'USD', variable INTEGER, free INTEGER, source TEXT, fetched_at INTEGER, created_at INTEGER);
CREATE TABLE usage_records (         -- HER LLM çağrısı için tek kayıt
  id TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, parent_agent_id TEXT,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,   -- kök oturum
  agent_session_id TEXT, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  provider_id TEXT, model_id TEXT, locality TEXT, backend TEXT, provider_request_id TEXT, run_id TEXT,
  purpose TEXT,                      -- agent|compaction|benchmark
  input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, cache_write_tokens INTEGER,
  reasoning_tokens INTEGER, total_tokens INTEGER,               -- sağlayıcı bildirmediyse NULL (tahmin üretilmez)
  usage_source TEXT,                 -- provider|estimated|unavailable|cache
  cost_usd REAL,                     -- bilinmiyorsa NULL
  cost_source TEXT,                  -- provider|pricing|estimated|free|local|cache|unavailable
  pricing_id TEXT REFERENCES model_pricing(id),
  requested_at INTEGER, responded_at INTEGER, status TEXT, finish_reason TEXT);
CREATE TABLE cost_budgets (id TEXT PRIMARY KEY,
  scope TEXT CHECK (scope IN ('session','project','agent','daily')), scope_id TEXT,
  limit_usd REAL, limit_tokens INTEGER, local_limit_tokens INTEGER, warn_ratio REAL, enabled INTEGER, created_at INTEGER);
```
**Çift sayım yok:** her `usage_records` satırı tek bir ajana (`agent_id`) aittir. Bir ajanın alt ağaç toplamı, kendisi ve torunlarının kayıtlarının toplamıdır; oturum toplamı kök oturumun (`session_id`) kayıtlarıdır (ajana bağlı olmayan elle sıkıştırma çağrıları dahil). Uygulama açılışında yarıda kalmış ajanlar `cancelled` olarak işaretlenir (`markInterrupted`).

## Migration 7 (Aşama 9.3 — prompt önbelleği)
```sql
ALTER TABLE usage_records ADD COLUMN cache_strategy TEXT;  -- none|implicit|anthropic|explicit-block|claude-agent
ALTER TABLE usage_records ADD COLUMN cache_ttl TEXT;       -- 5m|1h|NULL
```

## Migration 8 (Aşama 9.4 — yerel bağlam ve yanıt önbelleği)
```sql
CREATE TABLE file_context_cache (project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, path TEXT,
  size INTEGER, mtime_ms INTEGER, sha256 TEXT, terms TEXT /* JSON terim→sıklık */, updated_at INTEGER,
  PRIMARY KEY (project_id, path));
CREATE TABLE response_cache (key TEXT PRIMARY KEY /* sha256 */, provider_id TEXT, model_id TEXT,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, snapshot TEXT, events TEXT /* usage hariç */,
  input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, created_at INTEGER, hits INTEGER, last_hit_at INTEGER);
```

## Migration 9 (Aşama 9.7 — denetim günlükleri)
```sql
ALTER TABLE file_changes ADD COLUMN agent_id TEXT;      -- değişikliği yapan ajan
ALTER TABLE file_changes ADD COLUMN before_hash TEXT;   -- önceki içeriğin SHA-256'sı (yoksa NULL)
ALTER TABLE file_changes ADD COLUMN after_hash TEXT;    -- yeni içeriğin SHA-256'sı (silmede NULL)
CREATE TABLE command_log (id TEXT PRIMARY KEY, agent_id TEXT, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, tool_call_id TEXT, tool TEXT, command TEXT, cwd TEXT,
  exit_code INTEGER, timed_out INTEGER, cancelled INTEGER, output TEXT, started_at INTEGER, finished_at INTEGER);
-- usage_records yeniden kurulur (veri korunur): cost_source CHECK'ine 'subscription' eklenir
```

## Migration 10 (0.2.1 — oturum dallandırma, sabitleme, arşiv)
```sql
ALTER TABLE sessions ADD COLUMN forked_from_session_id TEXT;  -- dalın kaynağı (FK yok: kaynak silinince dal kalır)
ALTER TABLE sessions ADD COLUMN forked_from_message_id TEXT;  -- dallandırılan mesaj (NULL → oturumun tamamı)
ALTER TABLE sessions ADD COLUMN pinned_at INTEGER;            -- sabitlenme zamanı (NULL → sabit değil)
ALTER TABLE sessions ADD COLUMN archived_at INTEGER;          -- arşivlenme zamanı (arşivlenince pinned_at temizlenir)
CREATE INDEX idx_sessions_forked ON sessions(forked_from_session_id);
```
Dallandırma mesajları (meta dahil, özet `upTo` yeni kimliğe eşlenerek) kopyalar; `usage_records`, `agents`, checkpoint ve `file_changes` kopyalanmaz. Claude abonelik kotası (`claude.rateLimit`) `app_settings` içinde JSON olarak saklanır (token içermez).
