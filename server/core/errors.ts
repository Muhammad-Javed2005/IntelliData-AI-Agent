export type ErrorCode =
  | 'validation.invalid_field'
  | 'file.unsupported_format'
  | 'file.malformed'
  | 'file.encrypted'
  | 'file.too_large'
  | 'etl.plan_invalid'
  | 'etl.memory_limit'
  | 'auth.invalid_credentials'
  | 'auth.token_expired'
  | 'auth.token_invalid'
  | 'auth.email_unverified'
  | 'auth.account_suspended'
  | 'auth.forbidden'
  | 'consent.required'
  | 'policy.destination_blocked'
  | 'resource.not_found'
  | 'chat.connection_conflict'
  | 'chat.no_active_source'
  | 'proposal.expired'
  | 'proposal.hash_mismatch'
  | 'proposal.invalid_state'
  | 'task.already_cancelled'
  | 'task.concurrency_limit'
  | 'sql.validation_failed'
  | 'sql.multiple_statements'
  | 'sql.operation_not_permitted'
  | 'rate_limit.exceeded'
  | 'internal.error'
  | 'llm.provider_unavailable'
  | 'db.connection_failed'
  | 'db.auth_failed'
  | 'db.permission_denied'
  | 'db.timeout'
  | 'db.syntax_error'
  | 'db.constraint_error'
  | 'queue.unavailable';

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly field?: string;
  public readonly retryable: boolean;

  constructor(params: {
    code: ErrorCode;
    message: string;
    statusCode: number;
    field?: string;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'AppError';
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.field = params.field;
    this.retryable = params.retryable ?? false;
  }
}

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    field?: string;
    correlation_id: string;
    retryable: boolean;
  };
}
