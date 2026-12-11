import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  Table2,
  Eye,
  KeyRound,
  Link2,
  Search,
  Sparkles,
  Play,
} from 'lucide-react';
import { apiRequest, ApiClientError } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type {
  DbConnection,
  DbEngineType,
  SchemaObject,
  SchemaSnapshot,
} from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { FormField, Input, PasswordInput, Select } from '../../components/ui/FormControls';
import { StatusBadge } from '../../components/ui/StatusBadge';

const ENGINE_LABELS: Record<DbEngineType, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mssql: 'SQL Server',
  sqlite: 'SQLite',
};

const DEFAULT_PORTS: Record<'postgresql' | 'mysql' | 'mssql', number> = {
  postgresql: 5432,
  mysql: 3306,
  mssql: 1433,
};

export function ConnectionsListPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { pushToast } = useToast();
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [provisioningSample, setProvisioningSample] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DbConnection | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ connections: DbConnection[] }>('/v1/connections');
      setConnections(res.connections);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to load connections',
        message: err instanceof ApiClientError ? err.message : 'Network error',
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await apiRequest<{ ok: boolean; latency_ms: number }>(`/v1/connections/${id}/test`, {
        method: 'POST',
      });
      pushToast({
        type: 'success',
        title: 'Connection verified',
        message: `Responded in ${res.latency_ms} ms.`,
      });
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Connection test failed',
        message: err instanceof ApiClientError ? err.message : 'Unable to reach database.',
      });
      await load();
    } finally {
      setTestingId(null);
    }
  };

  const handleProvisionSample = async () => {
    setProvisioningSample(true);
    try {
      const res = await apiRequest<{ connection: DbConnection }>('/v1/connections/sample-sqlite', {
        method: 'POST',
      });
      pushToast({
        type: 'success',
        title: 'Sample database connected',
        message: `${res.connection.name} is ready for querying.`,
      });
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to provision sample DB',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    } finally {
      setProvisioningSample(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || confirmName !== deleteTarget.name) return;
    setDeleting(true);
    try {
      await apiRequest(`/v1/connections/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Connection deleted' });
      setDeleteTarget(null);
      setConfirmName('');
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Delete failed',
        message: err instanceof ApiClientError ? err.message : 'Unable to delete connection.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const filtered = connections.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.db_type.toLowerCase().includes(search.toLowerCase()) ||
      c.database_name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-[36px] text-[var(--text-primary)]">
            Connections
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Manage encrypted database connections and discover versioned schemas.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" loading={provisioningSample} onClick={handleProvisionSample}>
            <Sparkles className="w-4 h-4" />
            <span>Load Sample SQLite DB</span>
          </Button>
          <Button onClick={() => onNavigate('/connections/new')}>
            <Plus className="w-4 h-4" />
            <span>Add Connection</span>
          </Button>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter connections..."
          className="pl-9"
        />
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2].map((i) => (
            <Card key={i}>
              <Skeleton className="h-5 w-44 mb-3" />
              <Skeleton className="h-4 w-64 mb-4" />
              <Skeleton className="h-9 w-full" />
            </Card>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Database}
          title={search ? 'No matching connections' : 'No database connections yet'}
          description={
            search
              ? 'Try clearing your search filter.'
              : 'Connect PostgreSQL, MySQL, SQL Server, or load our built-in Sample SQLite database to start querying.'
          }
          action={
            !search ? (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button onClick={handleProvisionSample} loading={provisioningSample}>
                  Load Sample SQLite DB
                </Button>
                <Button variant="outline" onClick={() => onNavigate('/connections/new')}>
                  Add Custom Connection
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((conn) => (
            <Card key={conn.id} className="flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/connections/${conn.id}`)}
                    className="text-base font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] transition-colors text-left truncate block"
                  >
                    {conn.name}
                  </button>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] mt-1">
                    <span>{ENGINE_LABELS[conn.db_type]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono truncate">{conn.host || 'local'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{conn.database_name}</span>
                  </div>
                </div>
                <StatusBadge status={conn.status} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-default)]">
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  {conn.last_tested_at
                    ? `Tested ${new Date(conn.last_tested_at).toLocaleString()}`
                    : 'Not tested yet'}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    loading={testingId === conn.id}
                    onClick={() => handleTest(conn.id)}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Test</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onNavigate(`/connections/${conn.id}/schema`)}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Schema</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDeleteTarget(conn)}
                    aria-label={`Delete ${conn.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          setDeleteTarget(null);
          setConfirmName('');
        }}
        title="Delete database connection"
        description="Deleting a connection fails any in-flight tasks and removes its stored credentials."
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            Type <span className="font-mono font-semibold text-[var(--text-primary)]">{deleteTarget?.name}</span> to confirm deletion.
          </p>
          <Input
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={deleteTarget?.name}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setDeleteTarget(null);
                setConfirmName('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={confirmName !== deleteTarget?.name}
              loading={deleting}
              onClick={handleDelete}
            >
              Delete connection
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

export function NewConnectionPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { pushToast } = useToast();
  const [name, setName] = useState('');
  const [dbType, setDbType] = useState<DbEngineType>('postgresql');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5432');
  const [databaseName, setDatabaseName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [sqliteFileId, setSqliteFileId] = useState('');
  const [sqliteFiles, setSqliteFiles] = useState<Array<{ id: string; original_name: string }>>([]);
  const [testPassed, setTestPassed] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ files: Array<{ id: string; original_name: string; file_ext: string }> }>('/v1/files')
      .then((res) => {
        setSqliteFiles(res.files.filter((f) => f.file_ext === '.db' || f.file_ext === '.sqlite'));
      })
      .catch(() => {});
  }, []);

  const handleEngineChange = (next: DbEngineType) => {
    setDbType(next);
    setTestPassed(false);
    setError(null);
    if (next !== 'sqlite') {
      setPort(String(DEFAULT_PORTS[next]));
    }
  };

  const handleTest = async () => {
    setError(null);
    setTesting(true);
    setTestPassed(false);
    try {
      const res = await apiRequest<{ ok: boolean; latency_ms: number }>('/v1/connections/test', {
        method: 'POST',
        body: JSON.stringify({
          db_type: dbType,
          host,
          port: Number(port) || undefined,
          database_name: databaseName,
          username,
          password,
          sqlite_file_id: sqliteFileId || undefined,
        }),
      });
      setTestPassed(res.ok);
      pushToast({
        type: 'success',
        title: 'Connection test succeeded',
        message: `Verified in ${res.latency_ms} ms.`,
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPassed) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ connection: DbConnection }>('/v1/connections', {
        method: 'POST',
        body: JSON.stringify({
          name,
          db_type: dbType,
          host,
          port: Number(port) || undefined,
          database_name: databaseName,
          username,
          password,
          sqlite_file_id: sqliteFileId || undefined,
        }),
      });
      pushToast({ type: 'success', title: 'Connection saved & schema discovered' });
      onNavigate(`/connections/${res.connection.id}/schema`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save connection.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-[28px] font-bold leading-[36px] text-[var(--text-primary)]">
          Add Database Connection
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Test connectivity before saving. Credentials are envelope-encrypted at rest.
        </p>
      </div>

      <Card padding="large">
        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-lg border border-red-300/70 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-[var(--status-danger)]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Connection name" htmlFor="conn-name" required>
            <Input
              id="conn-name"
              placeholder="Production Analytics Replica"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </FormField>

          <FormField label="Database engine" htmlFor="conn-type" required>
            <Select
              id="conn-type"
              value={dbType}
              onChange={(e) => handleEngineChange(e.target.value as DbEngineType)}
            >
              <option value="postgresql">PostgreSQL</option>
              <option value="mysql">MySQL</option>
              <option value="mssql">SQL Server</option>
              <option value="sqlite">SQLite (Isolated File)</option>
            </Select>
          </FormField>

          {dbType === 'sqlite' ? (
            <FormField
              label="Owned SQLite database file"
              htmlFor="sqlite-file"
              hint="Select an uploaded .db/.sqlite file or provision the sample DB from the Connections list."
              required
            >
              <Select
                id="sqlite-file"
                value={sqliteFileId}
                onChange={(e) => {
                  setSqliteFileId(e.target.value);
                  setTestPassed(false);
                }}
              >
                <option value="">Select SQLite file...</option>
                {sqliteFiles.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.original_name}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <FormField
                    label="Host"
                    htmlFor="conn-host"
                    hint="Public hostname or IP. Private/loopback addresses are blocked by SSRF policy."
                    required
                  >
                    <Input
                      id="conn-host"
                      placeholder="db.analytics.example.com"
                      value={host}
                      onChange={(e) => {
                        setHost(e.target.value);
                        setTestPassed(false);
                      }}
                      required
                    />
                  </FormField>
                </div>
                <FormField label="Port" htmlFor="conn-port" required>
                  <Input
                    id="conn-port"
                    type="number"
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                      setTestPassed(false);
                    }}
                    required
                  />
                </FormField>
              </div>

              <FormField label="Database name" htmlFor="conn-db" required>
                <Input
                  id="conn-db"
                  placeholder="analytics_prod"
                  value={databaseName}
                  onChange={(e) => {
                    setDatabaseName(e.target.value);
                    setTestPassed(false);
                  }}
                  required
                />
              </FormField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Username" htmlFor="conn-user" required>
                  <Input
                    id="conn-user"
                    placeholder="readonly_analyst"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setTestPassed(false);
                    }}
                    required
                  />
                </FormField>
                <FormField label="Password" htmlFor="conn-pw" required>
                  <PasswordInput
                    id="conn-pw"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setTestPassed(false);
                    }}
                    required
                  />
                </FormField>
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border-default)]">
            <Button variant="outline" onClick={() => onNavigate('/connections')}>
              Cancel
            </Button>
            <div className="flex items-center gap-2.5">
              <Button type="button" variant="secondary" loading={testing} onClick={handleTest}>
                {testPassed ? <CheckCircle2 className="w-4 h-4 text-[var(--status-success)]" /> : null}
                <span>{testPassed ? 'Tested OK' : 'Test Connection'}</span>
              </Button>
              <Button type="submit" disabled={!testPassed} loading={saving}>
                Save Connection
              </Button>
            </div>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function ConnectionDetailsPage({
  connectionId,
  onNavigate,
}: {
  connectionId: string;
  onNavigate: (path: string) => void;
}) {
  const { pushToast } = useToast();
  const [data, setData] = useState<{
    connection: DbConnection;
    latest_snapshot: SchemaSnapshot | null;
    capabilities: Record<string, boolean>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [replacePassword, setReplacePassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        connection: DbConnection;
        latest_snapshot: SchemaSnapshot | null;
        capabilities: Record<string, boolean>;
      }>(`/v1/connections/${connectionId}`);
      setData(res);
      setName(res.connection.name);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Connection unavailable',
        message: err instanceof ApiClientError ? err.message : 'Not found',
      });
    } finally {
      setLoading(false);
    }
  }, [connectionId, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest(`/v1/connections/${connectionId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          ...(replacePassword && newPassword ? { password: newPassword } : {}),
        }),
      });
      setReplacePassword(false);
      setNewPassword('');
      pushToast({ type: 'success', title: 'Connection updated' });
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Update failed',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-6 w-48 mb-4" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  if (!data) {
    return (
      <EmptyState
        icon={Database}
        title="Connection not found"
        description="The requested database connection does not exist or is not accessible."
        action={<Button onClick={() => onNavigate('/connections')}>Back to Connections</Button>}
      />
    );
  }

  const { connection, latest_snapshot, capabilities } = data;

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-[28px] font-bold text-[var(--text-primary)]">{connection.name}</h1>
            <StatusBadge status={connection.status} />
          </div>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {ENGINE_LABELS[connection.db_type]} · {connection.host || 'local'} · {connection.database_name}
          </p>
        </div>
        <Button onClick={() => onNavigate(`/connections/${connection.id}/schema`)}>
          <Table2 className="w-4 h-4" />
          <span>Explore Schema</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card>
          <h2 className="text-base font-semibold text-[var(--text-primary)] mb-4">Configuration</h2>
          <form onSubmit={handleUpdate} className="space-y-4">
            <FormField label="Connection name" htmlFor="edit-conn-name">
              <Input
                id="edit-conn-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </FormField>

            {connection.db_type !== 'sqlite' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    Stored Password
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplacePassword((v) => !v)}
                    className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    {replacePassword ? 'Cancel replace' : 'Replace secret'}
                  </button>
                </div>
                {replacePassword ? (
                  <PasswordInput
                    placeholder="Enter new database password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                ) : (
                  <Input value="••••••••••••••••" disabled />
                )}
              </div>
            )}

            <Button type="submit" loading={saving}>
              Save Changes
            </Button>
          </form>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Adapter Capabilities & Snapshot
          </h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Snapshot version</dt>
              <dd className="font-mono tabular-nums font-semibold">
                {latest_snapshot ? `v${latest_snapshot.version}` : 'None'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Discovered objects</dt>
              <dd className="font-mono tabular-nums font-semibold">
                {latest_snapshot?.object_count ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Read-only enforcement</dt>
              <dd>{capabilities.readOnlyEnforcement ? 'Supported' : 'No'}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Transactional DML</dt>
              <dd>{capabilities.transactionalDml ? 'Supported' : 'No'}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}

export function SchemaExplorerPage({
  connectionId,
  onNavigate,
}: {
  connectionId: string;
  onNavigate: (path: string) => void;
}) {
  const { pushToast } = useToast();
  const [connection, setConnection] = useState<DbConnection | null>(null);
  const [snapshot, setSnapshot] = useState<SchemaSnapshot | null>(null);
  const [selected, setSelected] = useState<SchemaObject | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        connection: DbConnection;
        latest_snapshot: SchemaSnapshot | null;
      }>(`/v1/connections/${connectionId}`);
      setConnection(res.connection);
      setSnapshot(res.latest_snapshot);
      if (res.latest_snapshot?.objects?.length) {
        setSelected((prev) => {
          if (prev) {
            return (
              res.latest_snapshot!.objects.find(
                (o) => o.name === prev.name && o.schema_name === prev.schema_name
              ) || res.latest_snapshot!.objects[0]
            );
          }
          return res.latest_snapshot!.objects[0];
        });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to load schema',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    } finally {
      setLoading(false);
    }
  }, [connectionId, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await apiRequest<{ snapshot: SchemaSnapshot }>(
        `/v1/connections/${connectionId}/schema-refresh`,
        { method: 'POST' }
      );
      setSnapshot(res.snapshot);
      if (res.snapshot.objects.length) {
        setSelected(res.snapshot.objects[0]);
      }
      pushToast({
        type: 'success',
        title: 'Schema refreshed',
        message: `Snapshot v${res.snapshot.version} captured (${res.snapshot.object_count} objects).`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Schema refresh failed',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    } finally {
      setRefreshing(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-8 w-64 mb-4" />
        <Skeleton className="h-64 w-full" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold text-[var(--text-primary)]">
            {connection?.name || 'Schema Explorer'}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
            <span>Snapshot {snapshot ? `v${snapshot.version}` : 'none'}</span>
            {snapshot && (
              <>
                <span aria-hidden="true">·</span>
                <span>Captured {new Date(snapshot.captured_at).toLocaleString()}</span>
                <span aria-hidden="true">·</span>
                <span>{snapshot.object_count} objects</span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" onClick={() => onNavigate(`/connections/${connectionId}`)}>
            Details
          </Button>
          <Button onClick={handleRefresh} loading={refreshing}>
            <RefreshCw className="w-4 h-4" />
            <span>Refresh Schema</span>
          </Button>
        </div>
      </div>

      {!snapshot || snapshot.objects.length === 0 ? (
        <EmptyState
          icon={Table2}
          title="No schema objects discovered"
          description="Refresh the schema snapshot to introspect tables, views, and columns."
          action={
            <Button onClick={handleRefresh} loading={refreshing}>
              Refresh Schema
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card padding="compact" className="lg:col-span-4 space-y-1 max-h-[640px] overflow-y-auto">
            <p className="px-2 py-1.5 text-xs font-semibold text-[var(--text-muted)]">
              Tables & Views
            </p>
            {snapshot.objects.map((obj) => {
              const active =
                selected?.name === obj.name && selected?.schema_name === obj.schema_name;
              return (
                <button
                  key={`${obj.schema_name}.${obj.name}`}
                  type="button"
                  onClick={() => setSelected(obj)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left text-sm transition-colors ${
                    active
                      ? 'bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {obj.object_type === 'view' ? (
                      <Eye className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
                    ) : (
                      <Table2 className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <span className="truncate font-mono text-[13px]">{obj.name}</span>
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                    {obj.columns.length} cols
                  </span>
                </button>
              );
            })}
          </Card>

          <Card padding="none" className="lg:col-span-8 overflow-hidden">
            {selected && (
              <>
                <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold font-mono text-[var(--text-primary)]">
                      {selected.schema_name}.{selected.name}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                      {selected.object_type === 'view' ? 'View' : 'Table'}
                      {selected.row_estimate !== undefined ? ` · ~${selected.row_estimate} rows` : ''}
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                        <th className="py-2.5 px-4 font-semibold">Column</th>
                        <th className="py-2.5 px-4 font-semibold">Data Type</th>
                        <th className="py-2.5 px-4 font-semibold">Nullable</th>
                        <th className="py-2.5 px-4 font-semibold">Keys</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {selected.columns.map((col) => (
                        <tr key={col.name} className="hover:bg-[var(--bg-secondary)]/50">
                          <td className="py-2.5 px-4 font-mono text-[var(--text-primary)]">
                            {col.name}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[var(--text-secondary)]">
                            {col.data_type}
                          </td>
                          <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                            {col.nullable ? 'Yes' : 'No'}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-[var(--text-secondary)]">
                            <span className="inline-flex items-center gap-2">
                              {col.is_primary_key && (
                                <span className="inline-flex items-center gap-1 font-mono text-[var(--accent-primary)]">
                                  <KeyRound className="w-3 h-3" /> PK
                                </span>
                              )}
                              {col.is_foreign_key && (
                                <span className="inline-flex items-center gap-1 font-mono text-[var(--accent-secondary)]">
                                  <Link2 className="w-3 h-3" /> FK
                                  {col.references_table ? ` → ${col.references_table}` : ''}
                                </span>
                              )}
                              {!col.is_primary_key && !col.is_foreign_key && '—'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
