import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '0001_foundation_users_settings_audit',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email_normalized TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deactivated')),
        email_verified_at TEXT,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS platform_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_by TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        outcome TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_events_actor_id ON audit_events(actor_id);

      CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
      BEFORE UPDATE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
      BEFORE DELETE ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'audit_events is append-only');
      END;
    `,
  },
  {
    version: 2,
    name: '0002_auth_tokens_and_mail_outbox',
    sql: `
      CREATE TABLE IF NOT EXISTS email_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_email_tokens_user_purpose ON email_tokens(user_id, purpose);

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        family_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        replaced_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);

      CREATE TABLE IF NOT EXISTS dev_mail_outbox (
        id TEXT PRIMARY KEY,
        recipient_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        action_url TEXT NOT NULL,
        purpose TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: '0003_connections_secrets_snapshots_allowlist',
    sql: `
      CREATE TABLE IF NOT EXISTS db_connections (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        db_type TEXT NOT NULL CHECK (db_type IN ('postgresql', 'mysql', 'mssql', 'sqlite')),
        host TEXT NOT NULL DEFAULT '',
        port INTEGER NOT NULL DEFAULT 0,
        database_name TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL DEFAULT '',
        secret_ref TEXT NOT NULL DEFAULT '',
        sqlite_file_id TEXT,
        options_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'available', 'error', 'disabled')),
        last_error_code TEXT,
        last_tested_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_db_connections_owner ON db_connections(owner_id);

      CREATE TABLE IF NOT EXISTS connection_secrets (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL UNIQUE REFERENCES db_connections(id) ON DELETE CASCADE,
        ciphertext TEXT NOT NULL,
        wrapped_dek TEXT NOT NULL,
        iv TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        dek_iv TEXT NOT NULL,
        dek_auth_tag TEXT NOT NULL,
        key_id TEXT NOT NULL,
        algorithm TEXT NOT NULL DEFAULT 'aes-256-gcm',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_snapshots (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES db_connections(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        captured_at TEXT NOT NULL,
        objects_json TEXT NOT NULL,
        object_count INTEGER NOT NULL DEFAULT 0,
        checksum TEXT NOT NULL,
        is_latest INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_schema_snapshots_conn ON schema_snapshots(connection_id, version DESC);

      CREATE TABLE IF NOT EXISTS destination_allowlist (
        id TEXT PRIMARY KEY,
        host_pattern TEXT NOT NULL UNIQUE,
        reason TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: '0004_files_uploads_datasets',
    sql: `
      CREATE TABLE IF NOT EXISTS uploaded_files (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        original_name TEXT NOT NULL,
        storage_key TEXT NOT NULL UNIQUE,
        size_bytes INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        file_ext TEXT NOT NULL,
        checksum TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'expired', 'deleted')),
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_uploaded_files_owner ON uploaded_files(owner_id);

      CREATE TABLE IF NOT EXISTS upload_sessions (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_name TEXT NOT NULL,
        declared_size INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        chunk_size INTEGER NOT NULL,
        total_parts INTEGER NOT NULL,
        parts_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'failed', 'expired')),
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_upload_sessions_owner ON upload_sessions(owner_id);

      CREATE TABLE IF NOT EXISTS datasets (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        file_id TEXT NOT NULL REFERENCES uploaded_files(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        worksheet TEXT NOT NULL DEFAULT 'default',
        available_worksheets_json TEXT NOT NULL DEFAULT '["default"]',
        row_count INTEGER NOT NULL DEFAULT 0,
        column_count INTEGER NOT NULL DEFAULT 0,
        profile_json TEXT NOT NULL,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_datasets_owner ON datasets(owner_id);
      CREATE INDEX IF NOT EXISTS idx_datasets_file ON datasets(file_id);
    `,
  },
  {
    version: 5,
    name: '0005_tasks_llm_consents_agents',
    sql: `
      CREATE TABLE IF NOT EXISTS consents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        scope TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        provider_scope TEXT NOT NULL,
        granted_at TEXT NOT NULL,
        withdrawn_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_consents_user ON consents(user_id, scope);

      CREATE TABLE IF NOT EXISTS llm_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        base_url_ref TEXT NOT NULL DEFAULT '',
        data_class TEXT NOT NULL DEFAULT 'external',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS llm_models (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL REFERENCES llm_providers(id) ON DELETE CASCADE,
        model_name TEXT NOT NULL,
        task_classes_json TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        max_retries INTEGER NOT NULL DEFAULT 2,
        cost_tier TEXT NOT NULL DEFAULT 'standard',
        enabled INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        chat_id TEXT,
        type TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN (
          'queued', 'running', 'awaiting_clarification', 'awaiting_confirmation',
          'succeeded', 'failed', 'cancelled', 'expired'
        )),
        queue TEXT NOT NULL DEFAULT 'sql',
        idempotency_key TEXT,
        progress_pct INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        started_at TEXT,
        finished_at TEXT,
        error_code TEXT,
        error_message TEXT,
        cancel_requested_at TEXT,
        correlation_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_owner ON tasks(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);

      CREATE TABLE IF NOT EXISTS task_events (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        from_status TEXT,
        to_status TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_task_events_no_update
      BEFORE UPDATE ON task_events
      BEGIN
        SELECT RAISE(ABORT, 'task_events is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_task_events_no_delete
      BEFORE DELETE ON task_events
      BEGIN
        SELECT RAISE(ABORT, 'task_events is append-only');
      END;

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
        graph_version TEXT NOT NULL,
        checkpoint_json TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_node TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS llm_calls (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        fallback_from_id TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: '0006_chats_messages_sql_etl_results',
    sql: `
      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        active_connection_id TEXT REFERENCES db_connections(id) ON DELETE SET NULL,
        active_dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        running_summary TEXT NOT NULL DEFAULT '',
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_sessions_owner ON chat_sessions(owner_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        message_type TEXT NOT NULL CHECK (message_type IN ('user', 'assistant', 'clarification', 'proposal', 'result', 'system')),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS sql_proposals (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES db_connections(id) ON DELETE CASCADE,
        dialect TEXT NOT NULL,
        sql_text TEXT NOT NULL,
        sql_hash TEXT NOT NULL,
        statement_type TEXT NOT NULL,
        target_objects_json TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        explanation TEXT NOT NULL DEFAULT '',
        estimated_rows INTEGER,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
        snapshot_version INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected', 'expired', 'executed', 'failed')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS query_runs (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        proposal_id TEXT REFERENCES sql_proposals(id) ON DELETE SET NULL,
        status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'rolled_back')),
        duration_ms INTEGER NOT NULL DEFAULT 0,
        row_count INTEGER NOT NULL DEFAULT 0,
        affected_rows INTEGER NOT NULL DEFAULT 0,
        committed INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_query_runs_no_update
      BEFORE UPDATE ON query_runs
      BEGIN
        SELECT RAISE(ABORT, 'query_runs is append-only');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_query_runs_no_delete
      BEFORE DELETE ON query_runs
      BEGIN
        SELECT RAISE(ABORT, 'query_runs is append-only');
      END;

      CREATE TABLE IF NOT EXISTS etl_plans (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        input_dataset_ids_json TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        plan_hash TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('validated', 'rejected', 'executed', 'failed')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS etl_runs (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        plan_id TEXT NOT NULL REFERENCES etl_plans(id) ON DELETE CASCADE,
        output_artifact_id TEXT,
        input_rows INTEGER NOT NULL DEFAULT 0,
        output_rows INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS result_artifacts (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        storage_key TEXT NOT NULL,
        format TEXT NOT NULL CHECK (format IN ('csv', 'json', 'xlsx')),
        columns_json TEXT NOT NULL DEFAULT '[]',
        preview_rows_json TEXT NOT NULL DEFAULT '[]',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        row_count INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_result_artifacts_owner ON result_artifacts(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_result_artifacts_task ON result_artifacts(task_id);
    `,
  },
  {
    version: 7,
    name: '0007_users_firebase_uid',
    sql: `
      ALTER TABLE users ADD COLUMN firebase_uid TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid);
    `,
  },
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec('BEGIN;');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        new Date().toISOString()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  seedDefaults(db);
}

export interface SeedDefaultsData {
  settings: Array<[string, unknown]>;
  provider: {
    id: string;
    name: string;
    kind: string;
    base_url_ref: string;
    data_class: string;
    enabled: number;
  };
  models: Array<{
    id: string;
    provider_id: string;
    model_name: string;
    task_classes_json: string;
    capabilities_json: string;
    timeout_ms: number;
    max_retries: number;
    cost_tier: string;
    enabled: number;
    is_default: number;
  }>;
}

export function getSeedDefaultsData(): SeedDefaultsData {
  return {
    settings: [
      ['max_upload_bytes', 104857600],
      ['chunk_size_bytes', 2097152],
      ['default_row_limit', 500],
      ['max_row_limit', 5000],
      ['max_export_rows', 100000],
      ['min_password_length', 12],
      ['sql_writes', false],
      ['generated_code_etl', false],
      ['sse_enabled', true],
      ['retention_days_files', 30],
      ['retention_days_artifacts', 14],
      ['max_concurrent_tasks_per_user', 3],
      ['global_queue_limit', 50],
      ['proposal_ttl_seconds', 600],
      ['etl_memory_row_cap', 250000],
    ],
    provider: {
      id: 'prov_google_gemini',
      name: 'Google Gemini',
      kind: 'google_genai',
      base_url_ref: 'env:GEMINI_API_KEY',
      data_class: 'external',
      enabled: 1,
    },
    models: [
      {
        id: 'mod_gemini_4_hydrogen',
        provider_id: 'prov_google_gemini',
        model_name: 'gemini-4-hydrogen',
        task_classes_json: JSON.stringify([
          'routing',
          'sql_generation',
          'etl_planning',
          'review',
          'summarisation',
        ]),
        capabilities_json: JSON.stringify({ structured_json: true, reasoning: true }),
        timeout_ms: 30000,
        max_retries: 2,
        cost_tier: 'standard',
        enabled: 1,
        is_default: 1,
      },
      {
        id: 'mod_gemini_35_flash_lite',
        provider_id: 'prov_google_gemini',
        model_name: 'gemini-3.5-flash-lite',
        task_classes_json: JSON.stringify(['routing', 'review', 'summarisation']),
        capabilities_json: JSON.stringify({ structured_json: true, reasoning: false }),
        timeout_ms: 20000,
        max_retries: 2,
        cost_tier: 'low',
        enabled: 1,
        is_default: 0,
      },
    ],
  };
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const data = getSeedDefaultsData();

  const insertSetting = db.prepare(
    `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO NOTHING`
  );
  for (const [k, v] of data.settings) {
    insertSetting.run(k, JSON.stringify(v), 'system', now);
  }

  db.prepare(
    `INSERT INTO llm_providers (id, name, kind, base_url_ref, data_class, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`
  ).run(
    data.provider.id,
    data.provider.name,
    data.provider.kind,
    data.provider.base_url_ref,
    data.provider.data_class,
    data.provider.enabled,
    now
  );

  const insertModel = db.prepare(
    `INSERT INTO llm_models
     (id, provider_id, model_name, task_classes_json, capabilities_json, timeout_ms, max_retries, cost_tier, enabled, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`
  );
  for (const m of data.models) {
    insertModel.run(
      m.id,
      m.provider_id,
      m.model_name,
      m.task_classes_json,
      m.capabilities_json,
      m.timeout_ms,
      m.max_retries,
      m.cost_tier,
      m.enabled,
      m.is_default
    );
  }
}
