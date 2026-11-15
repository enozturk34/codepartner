// Sıralı şema migration'ları. Her biri tek transaction içinde uygulanır,
// sürüm PRAGMA user_version içinde tutulur. Var olan migration'lar asla değiştirilmez.

export const MIGRATIONS: readonly string[] = [
  /* 1 */ `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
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
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_messages_session ON messages(session_id, created_at);
  CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE secrets (
    name TEXT PRIMARY KEY,
    cipher TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  /* 2 — Aşama 3: araç çağrıları ve dosya değişiklik günlüğü */ `
  CREATE TABLE tool_calls (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    tool TEXT NOT NULL,
    args TEXT NOT NULL,
    status TEXT NOT NULL,
    decision TEXT,
    output TEXT,
    is_error INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX idx_tool_calls_session ON tool_calls(session_id, created_at);
  CREATE TABLE file_changes (
    id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    tool_call_id TEXT REFERENCES tool_calls(id) ON DELETE SET NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    new_path TEXT,
    op TEXT NOT NULL CHECK (op IN ('create','modify','delete','rename')),
    before_text TEXT,
    after_text TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_file_changes_session ON file_changes(session_id, created_at);
  `,
  /* 3 — Aşama 4: izin modları/kuralları, geri alma, checkpoint */ `
  ALTER TABLE sessions ADD COLUMN permission_mode TEXT CHECK (permission_mode IN ('ask','auto','bypass'));
  ALTER TABLE projects ADD COLUMN settings TEXT;
  ALTER TABLE file_changes ADD COLUMN before_blob TEXT;
  ALTER TABLE file_changes ADD COLUMN reverted_at INTEGER;
  CREATE TABLE permission_rules (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('global','project','session')),
    scope_id TEXT,
    tool TEXT NOT NULL,
    pattern TEXT,
    effect TEXT NOT NULL CHECK (effect IN ('allow','deny','ask')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_permission_rules_scope ON permission_rules(scope, scope_id);
  CREATE TABLE checkpoints (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('git')),
    ref TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_checkpoints_project ON checkpoints(project_id, created_at DESC);
  `,
  /* 4 — Aşama 5: kullanıcı tanımlı OpenAI uyumlu sağlayıcılar (anahtarlar secrets tablosunda) */ `
  CREATE TABLE model_providers (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('custom')),
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    locality TEXT NOT NULL CHECK (locality IN ('local','cloud')),
    enabled INTEGER NOT NULL DEFAULT 1,
    config TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  /* 5 — Aşama 7: alt ajan oturumları, proje hafızası, MCP sunucuları */ `
  ALTER TABLE sessions ADD COLUMN parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE;
  ALTER TABLE sessions ADD COLUMN agent_role TEXT;
  CREATE INDEX idx_sessions_parent ON sessions(parent_id);
  ALTER TABLE tool_calls ADD COLUMN parent_id TEXT;
  ALTER TABLE tool_calls ADD COLUMN agent_role TEXT;
  ALTER TABLE tool_calls ADD COLUMN child_session_id TEXT;
  CREATE TABLE project_memory (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('fact','instruction','summary')),
    content TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('user','agent')),
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_project_memory ON project_memory(project_id, kind, updated_at DESC);
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    transport TEXT NOT NULL CHECK (transport IN ('stdio','http')),
    command TEXT,
    args TEXT NOT NULL DEFAULT '[]',
    url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  `
]
