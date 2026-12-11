export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'suspended' | 'deactivated';

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  status: UserStatus;
  email_verified: boolean;
  email_verified_at: string | null;
  created_at: string;
}

export interface ConsentRecord {
  id: string;
  scope: string;
  policy_version: string;
  provider_scope: string;
  granted_at: string;
  withdrawn_at: string | null;
}

export type DbEngineType = 'postgresql' | 'mysql' | 'mssql' | 'sqlite';
export type ConnectionStatus = 'untested' | 'available' | 'error' | 'disabled';

export interface DbConnection {
  id: string;
  name: string;
  db_type: DbEngineType;
  host: string;
  port: number;
  database_name: string;
  username: string;
  sqlite_file_id: string | null;
  status: ConnectionStatus;
  last_error_code: string | null;
  last_tested_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SchemaColumn {
  name: string;
  data_type: string;
  nullable: boolean;
  is_primary_key: boolean;
  is_foreign_key: boolean;
  references_table?: string;
}

export interface SchemaObject {
  schema_name: string;
  name: string;
  object_type: 'table' | 'view';
  row_estimate?: number;
  columns: SchemaColumn[];
}

export interface SchemaSnapshot {
  id: string;
  connection_id: string;
  version: number;
  captured_at: string;
  object_count: number;
  checksum: string;
  objects: SchemaObject[];
}

export interface DatasetColumnProfile {
  name: string;
  inferred_type: string;
  null_count: number;
  null_pct: number;
  distinct_estimate: number;
}

export interface DatasetProfile {
  columns: DatasetColumnProfile[];
  preview_rows: Record<string, unknown>[];
  warnings: string[];
}

export interface DatasetSummary {
  id: string;
  file_id: string;
  name: string;
  file_ext: string;
  size_bytes: number;
  worksheet: string;
  available_worksheets: string[];
  row_count: number;
  column_count: number;
  warnings: string[];
  expires_at: string;
  created_at: string;
  profile?: DatasetProfile;
}

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'awaiting_clarification'
  | 'awaiting_confirmation'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface TaskRecord {
  id: string;
  chat_id: string | null;
  type: string;
  status: TaskStatus;
  queue: string;
  progress_pct: number;
  summary: string;
  started_at: string | null;
  finished_at: string | null;
  error_code: string | null;
  error_message: string | null;
  cancel_requested_at: string | null;
  correlation_id: string;
  created_at: string;
  updated_at: string;
  events?: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    detail: Record<string, unknown>;
    created_at: string;
  }>;
  proposal?: SqlProposal | null;
  artifact?: ResultArtifact | null;
  etl_plan?: EtlPlanRecord | null;
}

export interface SqlProposal {
  id: string;
  task_id: string;
  connection_id: string;
  dialect: string;
  sql_text: string;
  sql_hash: string;
  statement_type: string;
  target_objects: string[];
  explanation: string;
  estimated_rows: number | null;
  risk_level: 'low' | 'medium' | 'high';
  snapshot_version: number;
  expires_at: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'expired' | 'executed' | 'failed';
}

export interface EtlPlanRecord {
  id: string;
  task_id: string;
  input_dataset_ids: string[];
  plan: {
    summary: string;
    steps: Array<{
      op: string;
      description: string;
      params: Record<string, unknown>;
    }>;
    output_format: 'csv' | 'json' | 'xlsx';
  };
  plan_hash: string;
  status: string;
}

export interface ResultArtifact {
  id: string;
  task_id: string;
  format: 'csv' | 'json' | 'xlsx';
  columns: Array<{ name: string; type: string }>;
  preview_rows: Record<string, unknown>[];
  size_bytes: number;
  row_count: number;
  duration_ms: number;
  expires_at: string;
  created_at: string;
}

export interface ChatSession {
  id: string;
  title: string;
  active_connection_id: string | null;
  active_dataset_id: string | null;
  source_name?: string | null;
  source_type?: 'connection' | 'dataset' | null;
  last_message_preview?: string | null;
  last_task_status?: TaskStatus | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  chat_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  message_type: 'user' | 'assistant' | 'clarification' | 'proposal' | 'result' | 'system';
  task_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  field?: string;
  correlation_id: string;
  retryable: boolean;
}
