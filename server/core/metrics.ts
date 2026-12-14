import type { AppDbExecutor } from '../db/database.ts';
import { getCircuitBreakerSnapshot } from '../llm/llmGateway.ts';

interface LatencyRing {
  samples: number[];
  maxSamples: number;
}

const MAX_LATENCY_SAMPLES = 500;
const httpMetrics = {
  totalRequests: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  latencies: { samples: [], maxSamples: MAX_LATENCY_SAMPLES } as LatencyRing,
};

export function recordHttpMetric(statusCode: number, durationMs: number): void {
  httpMetrics.totalRequests += 1;
  if (statusCode >= 500) httpMetrics.status5xx += 1;
  else if (statusCode >= 400) httpMetrics.status4xx += 1;
  else if (statusCode >= 200) httpMetrics.status2xx += 1;

  httpMetrics.latencies.samples.push(Math.max(0, Math.round(durationMs)));
  if (httpMetrics.latencies.samples.length > httpMetrics.latencies.maxSamples) {
    httpMetrics.latencies.samples.shift();
  }
}

export function resetOperationalMetrics(): void {
  httpMetrics.totalRequests = 0;
  httpMetrics.status2xx = 0;
  httpMetrics.status4xx = 0;
  httpMetrics.status5xx = 0;
  httpMetrics.latencies.samples = [];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

export async function getOperationalMetrics(db: AppDbExecutor) {
  const sorted = [...httpMetrics.latencies.samples].sort((a, b) => a - b);
  const avgMs =
    sorted.length > 0
      ? Math.round(sorted.reduce((sum, n) => sum + n, 0) / sorted.length)
      : 0;

  const taskCountsRows = await db.all<{ status: string; cnt: number | string }>(
    'SELECT status, COUNT(*) AS cnt FROM tasks GROUP BY status'
  );
  const tasksByStatus: Record<string, number> = {};
  for (const r of taskCountsRows) {
    tasksByStatus[r.status] = Number(r.cnt ?? 0);
  }

  const rawCounts = await db.get<Record<string, number | string>>(
    `SELECT
      (SELECT COUNT(*) FROM users) AS total_users,
      (SELECT COUNT(*) FROM users WHERE status = 'active') AS active_users,
      (SELECT COUNT(*) FROM db_connections) AS total_connections,
      (SELECT COUNT(*) FROM datasets) AS total_datasets,
      (SELECT COUNT(*) FROM chat_sessions) AS total_chats,
      (SELECT COUNT(*) FROM result_artifacts) AS total_artifacts`
  );

  const countsRow = {
    total_users: Number(rawCounts?.total_users ?? 0),
    active_users: Number(rawCounts?.active_users ?? 0),
    total_connections: Number(rawCounts?.total_connections ?? 0),
    total_datasets: Number(rawCounts?.total_datasets ?? 0),
    total_chats: Number(rawCounts?.total_chats ?? 0),
    total_artifacts: Number(rawCounts?.total_artifacts ?? 0),
  };

  const cutoff24h = new Date(Date.now() - 24 * 3600_000).toISOString();
  const llmStats = await db.get<{
    calls_24h: number | string;
    errors_24h: number | string | null;
    input_tokens_24h: number | string;
    output_tokens_24h: number | string;
    avg_latency_ms: number | string;
  }>(
    `SELECT
       COUNT(*) AS calls_24h,
       SUM(CASE WHEN error_code IS NOT NULL THEN 1 ELSE 0 END) AS errors_24h,
       COALESCE(SUM(input_tokens), 0) AS input_tokens_24h,
       COALESCE(SUM(output_tokens), 0) AS output_tokens_24h,
       COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
     FROM llm_calls
     WHERE created_at >= ?`,
    cutoff24h
  );

  return {
    http: {
      total_requests: httpMetrics.totalRequests,
      status_2xx: httpMetrics.status2xx,
      status_4xx: httpMetrics.status4xx,
      status_5xx: httpMetrics.status5xx,
      latency_avg_ms: avgMs,
      latency_p95_ms: percentile(sorted, 0.95),
    },
    entities: countsRow,
    tasks_by_status: tasksByStatus,
    llm_24h: {
      calls: Number(llmStats?.calls_24h ?? 0),
      errors: Number(llmStats?.errors_24h ?? 0),
      input_tokens: Number(llmStats?.input_tokens_24h ?? 0),
      output_tokens: Number(llmStats?.output_tokens_24h ?? 0),
      avg_latency_ms: Math.round(Number(llmStats?.avg_latency_ms ?? 0)),
    },
    circuit_breakers: getCircuitBreakerSnapshot(),
  };
}
