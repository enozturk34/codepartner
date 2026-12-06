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
  `,
  /* 6 — Aşama 9.0: ajan kayıtları/olayları, kullanım (token) kayıtları, fiyat anlık görüntüleri, bütçeler.
     Çift sayım yok: her usage kaydı tek bir ajana (agent_id) aittir; üst toplam = alt ağaç toplamı,
     oturum toplamı = kök oturumun (session_id) kayıtları. */ `
  CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    root_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    parent_agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
    tool_call_id TEXT,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    task TEXT NOT NULL,
    instruction TEXT,
    category TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued','planning','running','waiting_tool','waiting_approval','paused','completed','failed','cancelled')),
    provider_id TEXT,
    model_id TEXT,
    backend TEXT NOT NULL DEFAULT 'native',
    steps INTEGER NOT NULL DEFAULT 0,
    tool_call_count INTEGER NOT NULL DEFAULT 0,
    files_read TEXT NOT NULL DEFAULT '[]',
    files_changed TEXT NOT NULL DEFAULT '[]',
    last_action TEXT,
    current_action TEXT,
    error TEXT,
    retry_of TEXT REFERENCES agents(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER
  );
  CREATE INDEX idx_agents_root ON agents(root_session_id, created_at);
  CREATE INDEX idx_agents_parent ON agents(parent_agent_id);
  CREATE INDEX idx_agents_status ON agents(status);
  CREATE TABLE agent_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    data TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_agent_events_agent ON agent_events(agent_id, id);
  ALTER TABLE tool_calls ADD COLUMN agent_id TEXT;
  CREATE TABLE model_pricing (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    prompt REAL,
    completion REAL,
    cache_read REAL,
    cache_write REAL,
    reasoning REAL,
    currency TEXT NOT NULL DEFAULT 'USD',
    variable INTEGER NOT NULL DEFAULT 0,
    free INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_model_pricing_model ON model_pricing(provider_id, model_id, created_at DESC);
  CREATE TABLE usage_records (
    id TEXT PRIMARY KEY,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    parent_agent_id TEXT,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    agent_session_id TEXT,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    locality TEXT NOT NULL CHECK (locality IN ('local','cloud')),
    backend TEXT NOT NULL DEFAULT 'native',
    provider_request_id TEXT,
    run_id TEXT,
    purpose TEXT NOT NULL DEFAULT 'agent',
    input_tokens INTEGER,
    output_tokens INTEGER,
    cached_tokens INTEGER,
    cache_write_tokens INTEGER,
    reasoning_tokens INTEGER,
    total_tokens INTEGER,
    usage_source TEXT NOT NULL CHECK (usage_source IN ('provider','estimated','unavailable','cache')),
    cost_usd REAL,
    cost_source TEXT NOT NULL CHECK (cost_source IN ('provider','pricing','estimated','free','local','cache','unavailable')),
    pricing_id TEXT REFERENCES model_pricing(id),
    requested_at INTEGER NOT NULL,
    responded_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('ok','error','cancelled')),
    finish_reason TEXT
  );
  CREATE INDEX idx_usage_session ON usage_records(session_id, requested_at);
  CREATE INDEX idx_usage_agent ON usage_records(agent_id);
  CREATE INDEX idx_usage_time ON usage_records(requested_at);
  CREATE TABLE cost_budgets (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('session','project','agent','daily')),
    scope_id TEXT,
    limit_usd REAL,
    limit_tokens INTEGER,
    local_limit_tokens INTEGER,
    warn_ratio REAL NOT NULL DEFAULT 0.8,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  `,
  /* 7 — Aşama 9.3: kullanım kaydında uygulanan prompt önbelleği stratejisi ve TTL */ `
  ALTER TABLE usage_records ADD COLUMN cache_strategy TEXT;
  ALTER TABLE usage_records ADD COLUMN cache_ttl TEXT;
  `,
  /* 8 — Aşama 9.4: yerel bağlam önbelleği (dosya terim dizini) ve güvenli yanıt önbelleği */ `
  CREATE TABLE file_context_cache (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime_ms INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    terms TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, path)
  );
  CREATE TABLE response_cache (
    key TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    snapshot TEXT NOT NULL,
    events TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    created_at INTEGER NOT NULL,
    hits INTEGER NOT NULL DEFAULT 0,
    last_hit_at INTEGER
  );
  `,
  /* 9 — Aşama 9.7: değişiklik günlüğünde ajan ve içerik özetleri (SHA-256), komut günlüğü, abonelik maliyet kaynağı.
     usage_records'un CHECK kısıtı genişletilir (SQLite'ta CHECK değiştirilemez: tablo yeniden kurulur, veri korunur). */ `
  ALTER TABLE file_changes ADD COLUMN agent_id TEXT;
  ALTER TABLE file_changes ADD COLUMN before_hash TEXT;
  ALTER TABLE file_changes ADD COLUMN after_hash TEXT;
  CREATE TABLE command_log (
    id TEXT PRIMARY KEY,
    agent_id TEXT,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    tool_call_id TEXT,
    tool TEXT NOT NULL,
    command TEXT NOT NULL,
    cwd TEXT NOT NULL,
    exit_code INTEGER,
    timed_out INTEGER NOT NULL DEFAULT 0,
    cancelled INTEGER NOT NULL DEFAULT 0,
    output TEXT,
    started_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX idx_command_log_agent ON command_log(agent_id, started_at);
  CREATE INDEX idx_command_log_session ON command_log(session_id, started_at);
  CREATE TABLE usage_records_v9 (
    id TEXT PRIMARY KEY,
    agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
    parent_agent_id TEXT,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    agent_session_id TEXT,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    locality TEXT NOT NULL CHECK (locality IN ('local','cloud')),
    backend TEXT NOT NULL DEFAULT 'native',
    provider_request_id TEXT,
    run_id TEXT,
    purpose TEXT NOT NULL DEFAULT 'agent',
    input_tokens INTEGER,
    output_tokens INTEGER,
    cached_tokens INTEGER,
    cache_write_tokens INTEGER,
    reasoning_tokens INTEGER,
    total_tokens INTEGER,
    usage_source TEXT NOT NULL CHECK (usage_source IN ('provider','estimated','unavailable','cache')),
    cost_usd REAL,
    cost_source TEXT NOT NULL CHECK (cost_source IN ('provider','pricing','estimated','free','local','cache','subscription','unavailable')),
    pricing_id TEXT REFERENCES model_pricing(id),
    requested_at INTEGER NOT NULL,
    responded_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('ok','error','cancelled')),
    finish_reason TEXT,
    cache_strategy TEXT,
    cache_ttl TEXT
  );
  INSERT INTO usage_records_v9 (id, agent_id, parent_agent_id, session_id, agent_session_id, project_id, provider_id, model_id, locality, backend, provider_request_id, run_id, purpose, input_tokens, output_tokens, cached_tokens, cache_write_tokens, reasoning_tokens, total_tokens, usage_source, cost_usd, cost_source, pricing_id, requested_at, responded_at, status, finish_reason, cache_strategy, cache_ttl) SELECT id, agent_id, parent_agent_id, session_id, agent_session_id, project_id, provider_id, model_id, locality, backend, provider_request_id, run_id, purpose, input_tokens, output_tokens, cached_tokens, cache_write_tokens, reasoning_tokens, total_tokens, usage_source, cost_usd, cost_source, pricing_id, requested_at, responded_at, status, finish_reason, cache_strategy, cache_ttl FROM usage_records;
  DROP TABLE usage_records;
  ALTER TABLE usage_records_v9 RENAME TO usage_records;
  CREATE INDEX idx_usage_session ON usage_records(session_id, requested_at);
  CREATE INDEX idx_usage_agent ON usage_records(agent_id);
  CREATE INDEX idx_usage_time ON usage_records(requested_at);
  `,
  // 10 — Oturum dallandırma (kaynak oturum/mesaj), sabitleme ve arşiv (0.2.1)
  `
  ALTER TABLE sessions ADD COLUMN forked_from_session_id TEXT;
  ALTER TABLE sessions ADD COLUMN forked_from_message_id TEXT;
  ALTER TABLE sessions ADD COLUMN pinned_at INTEGER;
  ALTER TABLE sessions ADD COLUMN archived_at INTEGER;
  CREATE INDEX idx_sessions_forked ON sessions(forked_from_session_id);
  `,
  // 11 — Merkezi AI Orchestrator (Aşama 10.4): görev analizi, plan görevleri (JSON) ve durumları
  `
  CREATE TABLE orchestrations (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    main_agent_id TEXT,
    central_provider_id TEXT NOT NULL,
    central_model_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('analyzing','planning','awaiting_approval','running','synthesizing','completed','failed','cancelled','rejected')),
    mode TEXT CHECK (mode IS NULL OR mode IN ('direct','delegate')),
    approval_mode TEXT NOT NULL CHECK (approval_mode IN ('ask','auto')),
    analysis TEXT,
    tasks TEXT NOT NULL DEFAULT '[]',
    summary TEXT,
    error TEXT,
    budget_usd REAL,
    estimated_cost_usd REAL,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX idx_orchestrations_session ON orchestrations(session_id, created_at);
  CREATE INDEX idx_orchestrations_request ON orchestrations(request_id);
  `
  ,
  // 12 — Akıllı model yönlendirici (Aşama 10.5): her dağıtımın yönlendirme kararı (adaylar, gerekçe, tahmin); gerçek kullanım
  // usage_records'tan ajan kimliğiyle okunur (çift sayım yok)
  `
  CREATE TABLE routing_decisions (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    orchestration_id TEXT,
    task_id TEXT,
    agent_id TEXT,
    profile TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('automatic','pinned','manual')),
    chosen_provider_id TEXT,
    chosen_model_id TEXT,
    decision TEXT NOT NULL,
    fallbacks TEXT NOT NULL DEFAULT '[]',
    estimated_cost_usd REAL,
    estimated_input_tokens INTEGER NOT NULL,
    estimated_output_tokens INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('planned','running','completed','failed','cancelled','skipped')),
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX idx_routing_session ON routing_decisions(session_id, created_at);
  CREATE INDEX idx_routing_agent ON routing_decisions(agent_id);
  CREATE INDEX idx_routing_orchestration ON routing_decisions(orchestration_id);
  `,
  // 13 — Birleşik çalışma modları (Aşama 10.6): görev başına mod (maliyet raporu usage_records.run_id ile birleştirir),
  // oturum/proje mod tercihi ve Free Mode güvenlik katmanının engellediği çağrılar
  `
  CREATE TABLE run_modes (
    request_id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    mode TEXT NOT NULL CHECK (mode IN ('manual','intelligent','free')),
    source TEXT NOT NULL CHECK (source IN ('global','project','session')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_run_modes_session ON run_modes(session_id, created_at);
  CREATE TABLE cost_guard_events (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    request_id TEXT,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    agent_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('llm','claude','media','tool')),
    stage TEXT NOT NULL CHECK (stage IN ('call','retry','fallback','route','media','tool')),
    provider_id TEXT,
    model_id TEXT,
    endpoint TEXT,
    reason TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN ('blocked','violation'))
  );
  CREATE INDEX idx_guard_time ON cost_guard_events(at);
  CREATE INDEX idx_guard_request ON cost_guard_events(request_id);
  ALTER TABLE sessions ADD COLUMN operating_mode TEXT CHECK (operating_mode IN ('manual','intelligent','free'));
  ALTER TABLE projects ADD COLUMN operating_mode TEXT CHECK (operating_mode IN ('manual','intelligent','free'));
  `,
  // 14 (2.1): OpenRouter'ın isteği yönlendirdiği gerçek sağlayıcı (yanıtın `provider` alanı); bilinmiyorsa NULL
  `
  ALTER TABLE usage_records ADD COLUMN upstream_provider TEXT;
  `,
  // 15 (2.1.1): yabancı anahtar sütunlarına indeks. Proje/oturum silinirken zincirleme silme (CASCADE / SET NULL)
  // her satır için indekssiz tabloyu baştan sona tarıyordu; büyük projede uygulama dakikalarca donuyordu
  `
  CREATE INDEX IF NOT EXISTS idx_tool_calls_message ON tool_calls(message_id);
  CREATE INDEX IF NOT EXISTS idx_file_changes_project ON file_changes(project_id);
  CREATE INDEX IF NOT EXISTS idx_file_changes_tool_call ON file_changes(tool_call_id);
  CREATE INDEX IF NOT EXISTS idx_checkpoints_session ON checkpoints(session_id);
  CREATE INDEX IF NOT EXISTS idx_project_memory_session ON project_memory(session_id);
  CREATE INDEX IF NOT EXISTS idx_agents_retry_of ON agents(retry_of);
  CREATE INDEX IF NOT EXISTS idx_agents_project ON agents(project_id);
  CREATE INDEX IF NOT EXISTS idx_agents_session ON agents(session_id);
  CREATE INDEX IF NOT EXISTS idx_response_cache_project ON response_cache(project_id);
  CREATE INDEX IF NOT EXISTS idx_command_log_project ON command_log(project_id);
  CREATE INDEX IF NOT EXISTS idx_usage_records_pricing ON usage_records(pricing_id);
  CREATE INDEX IF NOT EXISTS idx_usage_records_project ON usage_records(project_id);
  CREATE INDEX IF NOT EXISTS idx_run_modes_project ON run_modes(project_id);
  CREATE INDEX IF NOT EXISTS idx_cost_guard_session ON cost_guard_events(session_id);
  `
]
