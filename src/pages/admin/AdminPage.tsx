import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Globe,
  KeyRound,
  RefreshCw,
  ScrollText,
  Shield,
  Sliders,
  Trash2,
  Users,
} from 'lucide-react';
import { apiRequest, ApiClientError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { FormField, Input } from '../../components/ui/FormControls';
import { StatusBadge } from '../../components/ui/StatusBadge';

type AdminTab = 'overview' | 'users' | 'settings' | 'llm' | 'allowlist' | 'security' | 'audit';

interface AdminOverviewData {
  metrics: {
    http: {
      total_requests: number;
      status_2xx: number;
      status_4xx: number;
      status_5xx: number;
      latency_avg_ms: number;
      latency_p95_ms: number;
    };
    entities: Record<string, number>;
    tasks_by_status: Record<string, number>;
    llm_24h: {
      calls: number;
      errors: number;
      input_tokens: number;
      output_tokens: number;
      avg_latency_ms: number;
    };
  };
  security: {
    active_kek_id: string;
    active_jwt_key_id: string;
    previous_kek_configured: boolean;
  };
}

interface AdminUserItem {
  id: string;
  email: string;
  display_name: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended' | 'deactivated';
  email_verified: boolean;
  created_at: string;
}

interface LlmProviderItem {
  id: string;
  name: string;
  kind: string;
  data_class: string;
  enabled: number;
}

interface LlmModelItem {
  id: string;
  provider_id: string;
  provider_name: string;
  model_name: string;
  task_classes: string[];
  timeout_ms: number;
  cost_tier: string;
  enabled: number;
  is_default: number;
}

interface AllowlistEntry {
  id: string;
  host_pattern: string;
  reason: string;
  created_at: string;
}

interface AuditItem {
  id: string;
  actor_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: string;
  correlation_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export function AdminPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [providers, setProviders] = useState<LlmProviderItem[]>([]);
  const [models, setModels] = useState<LlmModelItem[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditItem[]>([]);

  const [newPattern, setNewPattern] = useState('');
  const [newReason, setNewReason] = useState('');
  const [rotatingKek, setRotatingKek] = useState(false);
  const [sweeping, setSweeping] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, us, st, llm, al, au] = await Promise.all([
        apiRequest<AdminOverviewData>('/v1/admin/overview'),
        apiRequest<{ users: AdminUserItem[] }>('/v1/admin/users'),
        apiRequest<{ settings: Record<string, unknown> }>('/v1/admin/settings'),
        apiRequest<{ providers: LlmProviderItem[]; models: LlmModelItem[] }>('/v1/admin/llm'),
        apiRequest<{ entries: AllowlistEntry[] }>('/v1/admin/allowlist'),
        apiRequest<{ events: AuditItem[] }>('/v1/admin/audit-events?limit=80'),
      ]);
      setOverview(ov);
      setUsers(us.users);
      setSettings(st.settings);
      setProviders(llm.providers);
      setModels(llm.models);
      setAllowlist(al.entries);
      setAuditEvents(au.events);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Admin console unavailable',
        message: err instanceof ApiClientError ? err.message : 'Unable to load admin data.',
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (user?.role === 'admin') {
      void loadAll();
    } else {
      setLoading(false);
    }
  }, [user?.role, loadAll]);

  if (user?.role !== 'admin') {
    return (
      <EmptyState
        icon={Shield}
        title="Administrator access required"
        description="Only workspace administrators can access platform settings, user governance, and audit logs."
      />
    );
  }

  async function toggleUserStatus(target: AdminUserItem) {
    const nextStatus = target.status === 'active' ? 'suspended' : 'active';
    try {
      await apiRequest(`/v1/admin/users/${target.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      pushToast({
        type: 'success',
        title: nextStatus === 'suspended' ? 'User suspended & sessions revoked' : 'User reactivated',
      });
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to update user status',
      });
    }
  }

  async function updateSetting(key: string, value: unknown) {
    try {
      const res = await apiRequest<{ settings: Record<string, unknown> }>('/v1/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ [key]: value }),
      });
      setSettings(res.settings);
      pushToast({ type: 'success', title: `Updated ${key}` });
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Setting update rejected',
      });
    }
  }

  async function toggleProvider(p: LlmProviderItem) {
    try {
      await apiRequest(`/v1/admin/llm/providers/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !p.enabled }),
      });
      pushToast({ type: 'info', title: `Provider ${p.name} updated` });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Update failed' });
    }
  }

  async function updateModel(m: LlmModelItem, patch: { enabled?: boolean; is_default?: boolean }) {
    try {
      await apiRequest(`/v1/admin/llm/models/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      pushToast({ type: 'success', title: `Model ${m.model_name} updated` });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Update failed' });
    }
  }

  async function addAllowlist(e: React.FormEvent) {
    e.preventDefault();
    if (!newPattern.trim() || !newReason.trim()) return;
    try {
      await apiRequest('/v1/admin/allowlist', {
        method: 'POST',
        body: JSON.stringify({ host_pattern: newPattern.trim(), reason: newReason.trim() }),
      });
      setNewPattern('');
      setNewReason('');
      pushToast({ type: 'success', title: 'Destination allowlist rule added' });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Could not add pattern' });
    }
  }

  async function deleteAllowlist(id: string) {
    try {
      await apiRequest(`/v1/admin/allowlist/${id}`, { method: 'DELETE' });
      pushToast({ type: 'info', title: 'Allowlist entry removed' });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Delete failed' });
    }
  }

  async function handleRotateKek() {
    setRotatingKek(true);
    try {
      const res = await apiRequest<{ rotated: number; total: number; keyId: string }>(
        '/v1/admin/security/rotate-dek-kek',
        { method: 'POST', body: JSON.stringify({}) }
      );
      pushToast({
        type: 'success',
        title: `Re-wrapped ${res.rotated} of ${res.total} connection secret(s) under ${res.keyId}`,
      });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Key rotation failed' });
    } finally {
      setRotatingKek(false);
    }
  }

  async function handleSweep() {
    setSweeping(true);
    try {
      const res = await apiRequest<{
        expiredArtifactsRemoved: number;
        expiredFilesCleaned: number;
        stuckTasksExpired: number;
      }>('/v1/admin/maintenance/sweep', { method: 'POST' });
      pushToast({
        type: 'success',
        title: 'Retention sweep finished',
        message: `Cleaned ${res.expiredArtifactsRemoved} artifacts, ${res.expiredFilesCleaned} files, ${res.stuckTasksExpired} stuck tasks.`,
      });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Sweep failed' });
    } finally {
      setSweeping(false);
    }
  }

  const tabs: Array<{ id: AdminTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', Icon: Activity },
    { id: 'users', label: 'Users', Icon: Users },
    { id: 'settings', label: 'Flags & Limits', Icon: Sliders },
    { id: 'llm', label: 'LLM Registry', Icon: Cpu },
    { id: 'allowlist', label: 'SSRF Allowlist', Icon: Globe },
    { id: 'security', label: 'Key Rotation', Icon: KeyRound },
    { id: 'audit', label: 'Audit Log', Icon: ScrollText },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Admin Console
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Platform governance, feature flags, model routing, key rotation, and audit compliance.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
          <RefreshCw className="w-4 h-4" />
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-default)] pb-3">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
              tab === id
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-32 w-full" />
        </Card>
      ) : (
        <>
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Card className="p-5">
                  <div className="text-xs text-[var(--text-muted)]">HTTP Requests (/v1)</div>
                  <div className="text-2xl font-bold tabular-nums mt-1">
                    {overview.metrics.http.total_requests.toLocaleString()}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                    p95 {overview.metrics.http.latency_p95_ms} ms · {overview.metrics.http.status_5xx} errors
                  </div>
                </Card>
                <Card className="p-5">
                  <div className="text-xs text-[var(--text-muted)]">LLM Calls (24h)</div>
                  <div className="text-2xl font-bold tabular-nums mt-1">
                    {overview.metrics.llm_24h.calls.toLocaleString()}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                    avg {overview.metrics.llm_24h.avg_latency_ms} ms · {overview.metrics.llm_24h.errors} failed
                  </div>
                </Card>
                <Card className="p-5">
                  <div className="text-xs text-[var(--text-muted)]">Users &amp; Workspaces</div>
                  <div className="text-2xl font-bold tabular-nums mt-1">
                    {overview.metrics.entities.active_users ?? 0} / {overview.metrics.entities.total_users ?? 0}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                    {overview.metrics.entities.total_connections ?? 0} connections · {overview.metrics.entities.total_datasets ?? 0} datasets
                  </div>
                </Card>
                <Card className="p-5">
                  <div className="text-xs text-[var(--text-muted)]">Active Signing &amp; KEK</div>
                  <div className="text-lg font-mono font-semibold mt-1 text-[var(--text-primary)]">
                    {overview.security.active_kek_id}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1 font-mono">
                    JWT: {overview.security.active_jwt_key_id}
                  </div>
                </Card>
              </div>
            </div>
          )}

          {tab === 'users' && (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)]/60 text-xs font-semibold text-[var(--text-secondary)]">
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Verified</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-3 px-4 font-mono text-xs">{u.email}</td>
                        <td className="py-3 px-4 text-[var(--text-secondary)]">{u.display_name || '—'}</td>
                        <td className="py-3 px-4 font-mono text-xs">{u.role}</td>
                        <td className="py-3 px-4 text-xs">{u.email_verified ? 'Yes' : 'No'}</td>
                        <td className="py-3 px-4">
                          <StatusBadge status={u.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          {u.id !== user.id && (
                            <Button
                              variant={u.status === 'active' ? 'danger' : 'secondary'}
                              size="sm"
                              onClick={() => void toggleUserStatus(u)}
                            >
                              {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'settings' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="p-5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    Confirmed SQL Writes (`sql_writes`)
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Allow users to confirm proposed INSERT, UPDATE, or DELETE statements inside transactions.
                  </p>
                </div>
                <Button
                  variant={settings.sql_writes ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => void updateSetting('sql_writes', !settings.sql_writes)}
                >
                  {settings.sql_writes ? 'Enabled' : 'Disabled'}
                </Button>
              </Card>

              <Card className="p-5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    SSE Task Streaming (`sse_enabled`)
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Stream real-time task state transitions to clients over Server-Sent Events.
                  </p>
                </div>
                <Button
                  variant={settings.sse_enabled ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => void updateSetting('sse_enabled', !settings.sse_enabled)}
                >
                  {settings.sse_enabled ? 'Enabled' : 'Disabled'}
                </Button>
              </Card>

              {(['default_row_limit', 'max_row_limit', 'max_concurrent_tasks_per_user', 'proposal_ttl_seconds'] as const).map(
                (key) => (
                  <Card key={key} className="p-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-mono font-semibold text-[var(--text-primary)]">{key}</div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5">
                        Current: <span className="font-mono">{String(settings[key] ?? '—')}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const cur = Number(settings[key] ?? 0);
                          const step = key.includes('limit') ? 100 : key === 'proposal_ttl_seconds' ? 60 : 1;
                          void updateSetting(key, Math.max(1, cur + step));
                        }}
                      >
                        + Increase
                      </Button>
                    </div>
                  </Card>
                )
              )}
            </div>
          )}

          {tab === 'llm' && (
            <div className="space-y-4">
              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Providers</h2>
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-4 py-2 border-b last:border-b-0 border-[var(--border-subtle)]"
                  >
                    <div>
                      <div className="text-sm font-medium text-[var(--text-primary)]">{p.name}</div>
                      <div className="text-xs text-[var(--text-muted)] font-mono">
                        {p.kind} · {p.data_class}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={p.enabled ? 'primary' : 'outline'}
                      onClick={() => void toggleProvider(p)}
                    >
                      {p.enabled ? 'Enabled' : 'Disabled'}
                    </Button>
                  </div>
                ))}
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Models</h2>
                {models.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-b last:border-b-0 border-[var(--border-subtle)]"
                  >
                    <div>
                      <div className="text-sm font-mono font-semibold text-[var(--text-primary)]">
                        {m.model_name}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {m.provider_name} · timeout {m.timeout_ms} ms · {m.task_classes.join(', ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {!m.is_default && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void updateModel(m, { is_default: true })}
                        >
                          Set Default
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={m.enabled ? 'primary' : 'outline'}
                        onClick={() => void updateModel(m, { enabled: !m.enabled })}
                      >
                        {m.enabled ? 'Enabled' : 'Disabled'}
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            </div>
          )}

          {tab === 'allowlist' && (
            <div className="space-y-4">
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-3">
                  Add SSRF Destination Exception
                </h2>
                <form onSubmit={(e) => void addAllowlist(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                  <FormField label="Host Pattern">
                    <Input
                      value={newPattern}
                      onChange={(e) => setNewPattern(e.target.value)}
                      placeholder="*.analytics.internal"
                      required
                    />
                  </FormField>
                  <FormField label="Justification">
                    <Input
                      value={newReason}
                      onChange={(e) => setNewReason(e.target.value)}
                      placeholder="Approved warehouse VPC peer"
                      required
                    />
                  </FormField>
                  <Button type="submit">Add Exception</Button>
                </form>
              </Card>

              <Card className="divide-y divide-[var(--border-subtle)]">
                {allowlist.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    No allowlist exceptions configured; strict public-only SSRF policy applies.
                  </div>
                ) : (
                  allowlist.map((entry) => (
                    <div key={entry.id} className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-mono text-sm text-[var(--text-primary)]">{entry.host_pattern}</div>
                        <div className="text-xs text-[var(--text-secondary)] mt-0.5">{entry.reason}</div>
                      </div>
                      <Button variant="ghost" size="icon" onClick={() => void deleteAllowlist(entry.id)}>
                        <Trash2 className="w-4 h-4 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  ))
                )}
              </Card>
            </div>
          )}

          {tab === 'security' && overview && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="p-6 space-y-4">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Connection Secret DEK/KEK Rotation
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Re-wraps every stored database password in `connection_secrets` with a freshly generated DEK under active KEK{' '}
                  <span className="font-mono font-semibold">{overview.security.active_kek_id}</span>.
                </p>
                <Button loading={rotatingKek} onClick={() => void handleRotateKek()}>
                  <KeyRound className="w-4 h-4" />
                  Re-wrap All Connection Secrets
                </Button>
              </Card>

              <Card className="p-6 space-y-4">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Retention &amp; Stuck Task Sweep
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Runs an immediate cleanup pass to purge expired result artifacts, expired upload files, and stuck tasks.
                </p>
                <Button variant="secondary" loading={sweeping} onClick={() => void handleSweep()}>
                  <RefreshCw className="w-4 h-4" />
                  Run Cleanup Sweep Now
                </Button>
              </Card>
            </div>
          )}

          {tab === 'audit' && (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)]/60 font-semibold text-[var(--text-secondary)]">
                      <th className="py-2.5 px-4">Timestamp</th>
                      <th className="py-2.5 px-4">Action</th>
                      <th className="py-2.5 px-4">Resource</th>
                      <th className="py-2.5 px-4">Outcome</th>
                      <th className="py-2.5 px-4">Correlation ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 px-4 whitespace-nowrap text-[var(--text-muted)]">
                          {new Date(ev.created_at).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[var(--text-primary)]">{ev.action}</td>
                        <td className="py-2.5 px-4 font-mono text-[var(--text-secondary)]">
                          {ev.resource_type}
                          {ev.resource_id ? `:${ev.resource_id.slice(0, 8)}` : ''}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusBadge status={ev.outcome === 'success' ? 'succeeded' : 'failed'} />
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[var(--text-muted)]">{ev.correlation_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
