import { bigint, index, integer, pgTable, text } from 'drizzle-orm/pg-core';

export const schemaMigrations = pgTable('schema_migrations', {
  version: integer('version').primaryKey(),
  name: text('name').notNull(),
  applied_at: text('applied_at').notNull(),
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  firebase_uid: text('firebase_uid').unique(),
  email_normalized: text('email_normalized').notNull().unique(),
  display_name: text('display_name').notNull().default(''),
  password_hash: text('password_hash').notNull(),
  status: text('status').notNull().default('active'),
  email_verified_at: text('email_verified_at'),
  role: text('role').notNull().default('user'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value_json: text('value_json').notNull(),
  updated_by: text('updated_by'),
  updated_at: text('updated_at').notNull(),
});

export const auditEvents = pgTable(
  'audit_events',
  {
    id: text('id').primaryKey(),
    actor_id: text('actor_id'),
    action: text('action').notNull(),
    resource_type: text('resource_type').notNull(),
    resource_id: text('resource_id'),
    outcome: text('outcome').notNull(),
    correlation_id: text('correlation_id').notNull(),
    metadata_json: text('metadata_json').notNull().default('{}'),
    created_at: text('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_events_created_at').on(table.created_at),
    index('idx_audit_events_actor_id').on(table.actor_id),
  ]
);

export const emailTokens = pgTable(
  'email_tokens',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    token_hash: text('token_hash').notNull().unique(),
    expires_at: text('expires_at').notNull(),
    consumed_at: text('consumed_at'),
    created_at: text('created_at').notNull(),
  },
  (table) => [index('idx_email_tokens_user_purpose').on(table.user_id, table.purpose)]
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    family_id: text('family_id').notNull(),
    token_hash: text('token_hash').notNull().unique(),
    expires_at: text('expires_at').notNull(),
    revoked_at: text('revoked_at'),
    replaced_by: text('replaced_by'),
    created_at: text('created_at').notNull(),
  },
  (table) => [
    index('idx_refresh_tokens_family').on(table.family_id),
    index('idx_refresh_tokens_user').on(table.user_id),
  ]
);

export const devMailOutbox = pgTable('dev_mail_outbox', {
  id: text('id').primaryKey(),
  recipient_email: text('recipient_email').notNull(),
  subject: text('subject').notNull(),
  body_text: text('body_text').notNull(),
  action_url: text('action_url').notNull(),
  purpose: text('purpose').notNull(),
  created_at: text('created_at').notNull(),
});

export const dbConnections = pgTable(
  'db_connections',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    db_type: text('db_type').notNull(),
    host: text('host').notNull().default(''),
    port: integer('port').notNull().default(0),
    database_name: text('database_name').notNull().default(''),
    username: text('username').notNull().default(''),
    secret_ref: text('secret_ref').notNull().default(''),
    sqlite_file_id: text('sqlite_file_id'),
    options_json: text('options_json').notNull().default('{}'),
    status: text('status').notNull().default('untested'),
    last_error_code: text('last_error_code'),
    last_tested_at: text('last_tested_at'),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [index('idx_db_connections_owner').on(table.owner_id)]
);

export const connectionSecrets = pgTable('connection_secrets', {
  id: text('id').primaryKey(),
  connection_id: text('connection_id')
    .notNull()
    .unique()
    .references(() => dbConnections.id, { onDelete: 'cascade' }),
  ciphertext: text('ciphertext').notNull(),
  wrapped_dek: text('wrapped_dek').notNull(),
  iv: text('iv').notNull(),
  auth_tag: text('auth_tag').notNull(),
  dek_iv: text('dek_iv').notNull(),
  dek_auth_tag: text('dek_auth_tag').notNull(),
  key_id: text('key_id').notNull(),
  algorithm: text('algorithm').notNull().default('aes-256-gcm'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});

export const schemaSnapshots = pgTable(
  'schema_snapshots',
  {
    id: text('id').primaryKey(),
    connection_id: text('connection_id')
      .notNull()
      .references(() => dbConnections.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    captured_at: text('captured_at').notNull(),
    objects_json: text('objects_json').notNull(),
    object_count: integer('object_count').notNull().default(0),
    checksum: text('checksum').notNull(),
    is_latest: integer('is_latest').notNull().default(1),
  },
  (table) => [index('idx_schema_snapshots_conn').on(table.connection_id, table.version)]
);

export const destinationAllowlist = pgTable('destination_allowlist', {
  id: text('id').primaryKey(),
  host_pattern: text('host_pattern').notNull().unique(),
  reason: text('reason').notNull(),
  created_by: text('created_by').notNull(),
  created_at: text('created_at').notNull(),
});

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    original_name: text('original_name').notNull(),
    storage_key: text('storage_key').notNull().unique(),
    size_bytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    content_type: text('content_type').notNull(),
    file_ext: text('file_ext').notNull(),
    checksum: text('checksum').notNull(),
    status: text('status').notNull().default('ready'),
    expires_at: text('expires_at').notNull(),
    created_at: text('created_at').notNull(),
  },
  (table) => [index('idx_uploaded_files_owner').on(table.owner_id)]
);

export const uploadSessions = pgTable(
  'upload_sessions',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    target_name: text('target_name').notNull(),
    declared_size: bigint('declared_size', { mode: 'number' }).notNull(),
    content_type: text('content_type').notNull(),
    chunk_size: integer('chunk_size').notNull(),
    total_parts: integer('total_parts').notNull(),
    parts_json: text('parts_json').notNull().default('[]'),
    status: text('status').notNull().default('open'),
    expires_at: text('expires_at').notNull(),
    created_at: text('created_at').notNull(),
  },
  (table) => [index('idx_upload_sessions_owner').on(table.owner_id)]
);

export const datasets = pgTable(
  'datasets',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    file_id: text('file_id')
      .notNull()
      .references(() => uploadedFiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    worksheet: text('worksheet').notNull().default('default'),
    available_worksheets_json: text('available_worksheets_json').notNull().default('["default"]'),
    row_count: integer('row_count').notNull().default(0),
    column_count: integer('column_count').notNull().default(0),
    profile_json: text('profile_json').notNull(),
    warnings_json: text('warnings_json').notNull().default('[]'),
    created_at: text('created_at').notNull(),
  },
  (table) => [
    index('idx_datasets_owner').on(table.owner_id),
    index('idx_datasets_file').on(table.file_id),
  ]
);

export const consents = pgTable(
  'consents',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    policy_version: text('policy_version').notNull(),
    provider_scope: text('provider_scope').notNull(),
    granted_at: text('granted_at').notNull(),
    withdrawn_at: text('withdrawn_at'),
  },
  (table) => [index('idx_consents_user').on(table.user_id, table.scope)]
);

export const llmProviders = pgTable('llm_providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  kind: text('kind').notNull(),
  base_url_ref: text('base_url_ref').notNull().default(''),
  data_class: text('data_class').notNull().default('external'),
  enabled: integer('enabled').notNull().default(1),
  created_at: text('created_at').notNull(),
});

export const llmModels = pgTable('llm_models', {
  id: text('id').primaryKey(),
  provider_id: text('provider_id')
    .notNull()
    .references(() => llmProviders.id, { onDelete: 'cascade' }),
  model_name: text('model_name').notNull(),
  task_classes_json: text('task_classes_json').notNull(),
  capabilities_json: text('capabilities_json').notNull().default('{}'),
  timeout_ms: integer('timeout_ms').notNull().default(30000),
  max_retries: integer('max_retries').notNull().default(2),
  cost_tier: text('cost_tier').notNull().default('standard'),
  enabled: integer('enabled').notNull().default(1),
  is_default: integer('is_default').notNull().default(0),
});

export const tasks = pgTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chat_id: text('chat_id'),
    type: text('type').notNull(),
    status: text('status').notNull(),
    queue: text('queue').notNull().default('sql'),
    idempotency_key: text('idempotency_key'),
    progress_pct: integer('progress_pct').notNull().default(0),
    summary: text('summary').notNull().default(''),
    started_at: text('started_at'),
    finished_at: text('finished_at'),
    error_code: text('error_code'),
    error_message: text('error_message'),
    cancel_requested_at: text('cancel_requested_at'),
    correlation_id: text('correlation_id').notNull().default(''),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_tasks_owner').on(table.owner_id, table.created_at),
    index('idx_tasks_status').on(table.status),
  ]
);

export const taskEvents = pgTable('task_events', {
  id: text('id').primaryKey(),
  task_id: text('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  from_status: text('from_status'),
  to_status: text('to_status').notNull(),
  detail_json: text('detail_json').notNull().default('{}'),
  created_at: text('created_at').notNull(),
});

export const agentRuns = pgTable('agent_runs', {
  id: text('id').primaryKey(),
  task_id: text('task_id')
    .notNull()
    .unique()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  graph_version: text('graph_version').notNull(),
  checkpoint_json: text('checkpoint_json').notNull(),
  retry_count: integer('retry_count').notNull().default(0),
  last_node: text('last_node').notNull(),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});

export const llmCalls = pgTable('llm_calls', {
  id: text('id').primaryKey(),
  task_id: text('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  provider_id: text('provider_id').notNull(),
  model_id: text('model_id').notNull(),
  prompt_version: text('prompt_version').notNull(),
  input_tokens: integer('input_tokens').notNull().default(0),
  output_tokens: integer('output_tokens').notNull().default(0),
  latency_ms: integer('latency_ms').notNull().default(0),
  fallback_from_id: text('fallback_from_id'),
  error_code: text('error_code'),
  created_at: text('created_at').notNull(),
});

export const chatSessions = pgTable(
  'chat_sessions',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    active_connection_id: text('active_connection_id').references(() => dbConnections.id, {
      onDelete: 'set null',
    }),
    active_dataset_id: text('active_dataset_id').references(() => datasets.id, {
      onDelete: 'set null',
    }),
    running_summary: text('running_summary').notNull().default(''),
    archived_at: text('archived_at'),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [index('idx_chat_sessions_owner').on(table.owner_id, table.updated_at)]
);

export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    chat_id: text('chat_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    message_type: text('message_type').notNull(),
    task_id: text('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    metadata_json: text('metadata_json').notNull().default('{}'),
    created_at: text('created_at').notNull(),
  },
  (table) => [index('idx_messages_chat').on(table.chat_id, table.created_at)]
);

export const sqlProposals = pgTable('sql_proposals', {
  id: text('id').primaryKey(),
  owner_id: text('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  task_id: text('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  connection_id: text('connection_id')
    .notNull()
    .references(() => dbConnections.id, { onDelete: 'cascade' }),
  dialect: text('dialect').notNull(),
  sql_text: text('sql_text').notNull(),
  sql_hash: text('sql_hash').notNull(),
  statement_type: text('statement_type').notNull(),
  target_objects_json: text('target_objects_json').notNull(),
  validation_json: text('validation_json').notNull(),
  explanation: text('explanation').notNull().default(''),
  estimated_rows: integer('estimated_rows'),
  risk_level: text('risk_level').notNull(),
  snapshot_version: integer('snapshot_version').notNull(),
  expires_at: text('expires_at').notNull(),
  status: text('status').notNull(),
  created_at: text('created_at').notNull(),
});

export const queryRuns = pgTable('query_runs', {
  id: text('id').primaryKey(),
  owner_id: text('owner_id').notNull(),
  task_id: text('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  proposal_id: text('proposal_id').references(() => sqlProposals.id, { onDelete: 'set null' }),
  status: text('status').notNull(),
  duration_ms: integer('duration_ms').notNull().default(0),
  row_count: integer('row_count').notNull().default(0),
  affected_rows: integer('affected_rows').notNull().default(0),
  committed: integer('committed').notNull().default(0),
  error_code: text('error_code'),
  created_at: text('created_at').notNull(),
});

export const etlPlans = pgTable('etl_plans', {
  id: text('id').primaryKey(),
  owner_id: text('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  task_id: text('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  input_dataset_ids_json: text('input_dataset_ids_json').notNull(),
  plan_json: text('plan_json').notNull(),
  plan_hash: text('plan_hash').notNull(),
  validation_json: text('validation_json').notNull(),
  status: text('status').notNull(),
  created_at: text('created_at').notNull(),
});

export const etlRuns = pgTable('etl_runs', {
  id: text('id').primaryKey(),
  owner_id: text('owner_id').notNull(),
  plan_id: text('plan_id')
    .notNull()
    .references(() => etlPlans.id, { onDelete: 'cascade' }),
  output_artifact_id: text('output_artifact_id'),
  input_rows: integer('input_rows').notNull().default(0),
  output_rows: integer('output_rows').notNull().default(0),
  duration_ms: integer('duration_ms').notNull().default(0),
  warnings_json: text('warnings_json').notNull().default('[]'),
  status: text('status').notNull(),
  created_at: text('created_at').notNull(),
});

export const resultArtifacts = pgTable(
  'result_artifacts',
  {
    id: text('id').primaryKey(),
    owner_id: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    task_id: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    storage_key: text('storage_key').notNull(),
    format: text('format').notNull(),
    columns_json: text('columns_json').notNull().default('[]'),
    preview_rows_json: text('preview_rows_json').notNull().default('[]'),
    size_bytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    row_count: integer('row_count').notNull().default(0),
    duration_ms: integer('duration_ms').notNull().default(0),
    expires_at: text('expires_at').notNull(),
    created_at: text('created_at').notNull(),
  },
  (table) => [
    index('idx_result_artifacts_owner').on(table.owner_id, table.created_at),
    index('idx_result_artifacts_task').on(table.task_id),
  ]
);
