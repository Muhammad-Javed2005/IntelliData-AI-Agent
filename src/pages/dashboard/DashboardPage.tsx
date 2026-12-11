import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  MessageSquare,
  Plus,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import type { ChatSession, DatasetSummary, DbConnection, TaskRecord } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';

export function DashboardPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [hasConsent, setHasConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creatingChat, setCreatingChat] = useState(false);
  const [provisioningSample, setProvisioningSample] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [connRes, dsRes, chatRes, taskRes, consentRes] = await Promise.all([
        apiRequest<{ connections: DbConnection[] }>('/v1/connections'),
        apiRequest<{ datasets: DatasetSummary[] }>('/v1/datasets'),
        apiRequest<{ chats: ChatSession[] }>('/v1/chats'),
        apiRequest<{ items: TaskRecord[] }>('/v1/tasks?limit=10'),
        apiRequest<{ active_ai_consent: unknown | null }>('/v1/me/consents'),
      ]);
      setConnections(connRes.connections);
      setDatasets(dsRes.datasets);
      setChats(chatRes.chats);
      setTasks(taskRes.items);
      setHasConsent(Boolean(consentRes.active_ai_consent));
    } catch {
      // Unverified users cannot access resource endpoints yet; fail quietly
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.email_verified) {
      void loadOverview();
    } else {
      setLoading(false);
    }
  }, [user?.email_verified, loadOverview]);

  async function handleStartSample() {
    setProvisioningSample(true);
    try {
      const res = await apiRequest<{ connection: DbConnection }>('/v1/connections/sample-sqlite', {
        method: 'POST',
      });
      pushToast({ type: 'success', title: 'Sample database connected' });
      const created = await apiRequest<{ chat: { id: string } }>('/v1/chats', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Sample Retail Analysis',
          active_connection_id: res.connection.id,
        }),
      });
      onNavigate(`/chats/${created.chat.id}`);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not provision sample database',
      });
    } finally {
      setProvisioningSample(false);
    }
  }

  async function handleNewChat() {
    setCreatingChat(true);
    try {
      const firstConn = connections[0]?.id ?? null;
      const firstDs = !firstConn ? (datasets[0]?.id ?? null) : null;
      const created = await apiRequest<{ chat: { id: string } }>('/v1/chats', {
        method: 'POST',
        body: JSON.stringify({
          title: 'New Analysis',
          active_connection_id: firstConn,
          active_dataset_id: firstDs,
        }),
      });
      onNavigate(`/chats/${created.chat.id}`);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not create chat',
      });
    } finally {
      setCreatingChat(false);
    }
  }

  const activeTasksCount = tasks.filter((t) =>
    ['queued', 'running', 'awaiting_clarification', 'awaiting_confirmation'].includes(t.status)
  ).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Welcome back{user?.display_name ? `, ${user.display_name}` : ''}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Query connected databases safely or transform uploaded datasets with declarative ETL.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {connections.length === 0 && (
            <Button
              variant="secondary"
              loading={provisioningSample}
              onClick={() => void handleStartSample()}
            >
              <Sparkles className="w-4 h-4" />
              Try Sample Database
            </Button>
          )}
          <Button loading={creatingChat} onClick={() => void handleNewChat()}>
            <Plus className="w-4 h-4" />
            New Chat
          </Button>
        </div>
      </div>

      {/* Bento Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5 cursor-pointer hover:border-[var(--accent-primary)]/40 transition-colors" onClick={() => onNavigate('/connections')}>
          <div className="flex items-center justify-between text-[var(--text-secondary)]">
            <span className="text-xs font-medium">Connections</span>
            <Database className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-3xl font-bold tabular-nums mt-2 text-[var(--text-primary)]">
            {loading ? '—' : connections.length}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">Verified SQL sources</p>
        </Card>

        <Card className="p-5 cursor-pointer hover:border-[var(--accent-primary)]/40 transition-colors" onClick={() => onNavigate('/datasets')}>
          <div className="flex items-center justify-between text-[var(--text-secondary)]">
            <span className="text-xs font-medium">Datasets</span>
            <FileSpreadsheet className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-3xl font-bold tabular-nums mt-2 text-[var(--text-primary)]">
            {loading ? '—' : datasets.length}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">CSV, JSON &amp; Excel files</p>
        </Card>

        <Card className="p-5 cursor-pointer hover:border-[var(--accent-primary)]/40 transition-colors" onClick={() => onNavigate('/chats')}>
          <div className="flex items-center justify-between text-[var(--text-secondary)]">
            <span className="text-xs font-medium">Conversations</span>
            <MessageSquare className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-3xl font-bold tabular-nums mt-2 text-[var(--text-primary)]">
            {loading ? '—' : chats.length}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">Saved analysis sessions</p>
        </Card>

        <Card className="p-5 cursor-pointer hover:border-[var(--accent-primary)]/40 transition-colors" onClick={() => onNavigate('/tasks')}>
          <div className="flex items-center justify-between text-[var(--text-secondary)]">
            <span className="text-xs font-medium">Active Tasks</span>
            <Activity className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-3xl font-bold tabular-nums mt-2 text-[var(--text-primary)]">
            {loading ? '—' : activeTasksCount}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">Running or awaiting action</p>
        </Card>
      </div>

      {/* Quick Start Checklist when workspace is fresh */}
      {!loading && (connections.length === 0 || datasets.length === 0 || !hasConsent) && (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Workspace Setup Checklist</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Complete any step below to start querying and transforming your data.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
            <div className="p-4 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)] flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    connections.length > 0 ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">Connect a Database</div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Attach PostgreSQL, MySQL, SQLite, or load the sample commerce database.
                  </p>
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/connections')}>
                Manage Connections
              </Button>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)] flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    datasets.length > 0 ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">Upload a Dataset</div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Resumable upload &amp; automatic profiling for CSV, JSON, and Excel.
                  </p>
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/datasets/upload')}>
                Upload File
              </Button>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)] flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    hasConsent ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">AI Processing Consent</div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Approve schema-only &amp; masked preview sharing before running prompts.
                  </p>
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/settings')}>
                Privacy Settings
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Two-Column Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Chats</h2>
            <button
              type="button"
              onClick={() => onNavigate('/chats')}
              className="text-xs font-medium text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
            >
              View all <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : chats.length === 0 ? (
            <EmptyState
              icon={MessageSquare}
              title="No chats yet"
              description="Start a new analysis to ask questions or build ETL pipelines."
              action={
                <Button size="sm" onClick={() => void handleNewChat()}>
                  Start Chat
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {chats.slice(0, 5).map((chat) => (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => onNavigate(`/chats/${chat.id}`)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-secondary)]/40 px-2 rounded-lg transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                      {chat.title}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                      {chat.source_name || 'No source attached'}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {chat.last_task_status ? (
                      <StatusBadge status={chat.last_task_status} />
                    ) : (
                      <span className="text-xs text-[var(--text-muted)]">
                        {new Date(chat.updated_at).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Tasks</h2>
            <button
              type="button"
              onClick={() => onNavigate('/tasks')}
              className="text-xs font-medium text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
            >
              View all <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No background tasks yet"
              description="Query runs, ETL transforms, and schema refreshes are tracked here."
            />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {tasks.slice(0, 5).map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onNavigate(`/tasks/${task.id}`)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-secondary)]/40 px-2 rounded-lg transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium font-mono text-[var(--text-primary)] truncate">
                      {task.type}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                      {task.summary || '—'}
                    </div>
                  </div>
                  <StatusBadge status={task.status} />
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
