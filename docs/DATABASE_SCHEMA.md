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

## Sonraki migration'lar (planlanan)
```sql
-- Aşama 2/5
CREATE TABLE model_providers (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,          -- ollama|lmstudio|openrouter|custom
  name TEXT NOT NULL, base_url TEXT NOT NULL,
  secret_name TEXT,                                 -- secrets.name
  enabled INTEGER NOT NULL DEFAULT 1, config TEXT,  -- JSON
  created_at INTEGER NOT NULL
);
CREATE TABLE model_settings (
  provider_id TEXT NOT NULL REFERENCES model_providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  capabilities TEXT NOT NULL,                       -- JSON: tools, vision, streaming, reasoning, contextLength, maxOutput
  params TEXT,                                      -- JSON: temperature vb.
  PRIMARY KEY (provider_id, model_id)
);

-- Aşama 4
-- Aşama 4
CREATE TABLE permission_rules (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL,         -- global|project|session
  scope_id TEXT, tool TEXT NOT NULL, pattern TEXT,
  effect TEXT NOT NULL CHECK (effect IN ('allow','deny','ask')),
  created_at INTEGER NOT NULL
);
CREATE TABLE checkpoints (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                               -- git|snapshot
  ref TEXT NOT NULL, label TEXT, created_at INTEGER NOT NULL
);

-- Aşama 7
CREATE TABLE project_memory (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                               -- fact|summary|instruction
  content TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
```
