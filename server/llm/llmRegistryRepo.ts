import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type LlmTaskClass =
  | 'routing'
  | 'sql_generation'
  | 'etl_planning'
  | 'review'
  | 'summarisation';

export interface LlmProviderRow {
  id: string;
  name: string;
  kind: string;
  base_url_ref: string;
  data_class: string;
  enabled: number;
  created_at: string;
}

export interface LlmModelRow {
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
}

export interface ResolvedModelCandidate {
  provider: LlmProviderRow;
  model: LlmModelRow;
}

export class LlmRegistryRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  listProviders(): LlmProviderRow[] {
    return this.db
      .prepare('SELECT * FROM llm_providers ORDER BY created_at ASC')
      .all() as unknown as LlmProviderRow[];
  }

  listModels(): Array<LlmModelRow & { provider_name: string; provider_enabled: number; data_class: string }> {
    return this.db
      .prepare(
        `SELECT m.*, p.name AS provider_name, p.enabled AS provider_enabled, p.data_class
         FROM llm_models m
         JOIN llm_providers p ON p.id = m.provider_id
         ORDER BY m.is_default DESC, m.model_name ASC`
      )
      .all() as unknown as Array<
      LlmModelRow & { provider_name: string; provider_enabled: number; data_class: string }
    >;
  }

  selectCandidates(taskClass: LlmTaskClass): ResolvedModelCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT
           m.id AS m_id, m.provider_id AS m_provider_id, m.model_name AS m_model_name,
           m.task_classes_json AS m_task_classes_json, m.capabilities_json AS m_capabilities_json,
           m.timeout_ms AS m_timeout_ms, m.max_retries AS m_max_retries, m.cost_tier AS m_cost_tier,
           m.enabled AS m_enabled, m.is_default AS m_is_default,
           p.id AS p_id, p.name AS p_name, p.kind AS p_kind, p.base_url_ref AS p_base_url_ref,
           p.data_class AS p_data_class, p.enabled AS p_enabled, p.created_at AS p_created_at
         FROM llm_models m
         JOIN llm_providers p ON p.id = m.provider_id
         WHERE m.enabled = 1 AND p.enabled = 1
         ORDER BY m.is_default DESC, m.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const candidates: ResolvedModelCandidate[] = [];
    for (const r of rows) {
      const classes = JSON.parse(String(r.m_task_classes_json || '[]')) as string[];
      if (!classes.includes(taskClass)) continue;
      candidates.push({
        provider: {
          id: String(r.p_id),
          name: String(r.p_name),
          kind: String(r.p_kind),
          base_url_ref: String(r.p_base_url_ref),
          data_class: String(r.p_data_class),
          enabled: Number(r.p_enabled),
          created_at: String(r.p_created_at),
        },
        model: {
          id: String(r.m_id),
          provider_id: String(r.m_provider_id),
          model_name: String(r.m_model_name),
          task_classes_json: String(r.m_task_classes_json),
          capabilities_json: String(r.m_capabilities_json),
          timeout_ms: Number(r.m_timeout_ms),
          max_retries: Number(r.m_max_retries),
          cost_tier: String(r.m_cost_tier),
          enabled: Number(r.m_enabled),
          is_default: Number(r.m_is_default),
        },
      });
    }
    return candidates;
  }

  recordCallMetadata(params: {
    taskId: string;
    providerId: string;
    modelId: string;
    promptVersion: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    fallbackFromId?: string | null;
    errorCode?: string | null;
  }): string {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO llm_calls
         (id, task_id, provider_id, model_id, prompt_version, input_tokens, output_tokens, latency_ms, fallback_from_id, error_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.taskId,
        params.providerId,
        params.modelId,
        params.promptVersion,
        params.inputTokens,
        params.outputTokens,
        params.latencyMs,
        params.fallbackFromId ?? null,
        params.errorCode ?? null,
        new Date().toISOString()
      );
    return id;
  }

  updateProviderEnabled(providerId: string, enabled: boolean): void {
    this.db
      .prepare('UPDATE llm_providers SET enabled = ? WHERE id = ?')
      .run(enabled ? 1 : 0, providerId);
  }

  updateModel(modelId: string, patch: { enabled?: boolean; isDefault?: boolean; timeoutMs?: number }): void {
    if (patch.isDefault) {
      this.db.prepare('UPDATE llm_models SET is_default = 0').run();
    }
    const sets: string[] = [];
    const vals: Array<number | string> = [];
    if (patch.enabled !== undefined) {
      sets.push('enabled = ?');
      vals.push(patch.enabled ? 1 : 0);
    }
    if (patch.isDefault !== undefined) {
      sets.push('is_default = ?');
      vals.push(patch.isDefault ? 1 : 0);
    }
    if (patch.timeoutMs !== undefined) {
      sets.push('timeout_ms = ?');
      vals.push(patch.timeoutMs);
    }
    if (sets.length === 0) return;
    vals.push(modelId);
    this.db.prepare(`UPDATE llm_models SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
}
