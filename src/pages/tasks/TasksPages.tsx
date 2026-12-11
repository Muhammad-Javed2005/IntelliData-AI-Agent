import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, ArrowLeft, Copy, RefreshCw, XCircle } from 'lucide-react';
import { apiRequest, getAccessToken } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type { TaskRecord, TaskStatus } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';

const TERMINAL_STATUSES = new Set<TaskStatus>(['succeeded', 'failed', 'cancelled', 'expired']);

function formatDuration(startedAt: string | null, finishedAt: string | null): string {
  if (!startedAt) return '—';
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const ms = Math.max(0, end - start);
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function TasksListPage({
  onSelectTask,
}: {
  onSelectTask: (taskId: string) => void;
}) {
  const { pushToast } = useToast();
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    try {
      const qs = statusFilter !== 'all' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest<{ items: TaskRecord[] }>(`/v1/tasks${qs}`);
      setTasks(res.items);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to load tasks',
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, pushToast]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  // Adaptive polling while active tasks exist
  useEffect(() => {
    const hasActive = tasks.some((t) => !TERMINAL_STATUSES.has(t.status));
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadTasks();
    }, 3000);
    return () => clearInterval(timer);
  }, [tasks, loadTasks]);

  async function handleCancel(e: React.MouseEvent, taskId: string) {
    e.stopPropagation();
    setCancellingId(taskId);
    try {
      await apiRequest(`/v1/tasks/${taskId}/cancel`, { method: 'POST' });
      pushToast({ type: 'info', title: 'Cancellation requested' });
      await loadTasks();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not cancel task',
      });
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">Tasks</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Track asynchronous query, ETL, and schema discovery runs.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadTasks()}>
          <RefreshCw className="w-4 h-4" />
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {['all', 'running', 'queued', 'awaiting_confirmation', 'succeeded', 'failed', 'cancelled'].map(
          (st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                statusFilter === st
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-elevated)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {st === 'all' ? 'All tasks' : st.replace(/_/g, ' ')}
            </button>
          )
        )}
      </div>

      {loading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No tasks found"
          description="Tasks created from chat prompts, ETL transforms, or schema refreshes appear here."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)]/60 text-xs font-semibold text-[var(--text-secondary)]">
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-4">Progress</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-sm">
                {tasks.map((task) => {
                  const isTerminal = TERMINAL_STATUSES.has(task.status);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => onSelectTask(task.id)}
                      className="hover:bg-[var(--bg-secondary)]/50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-xs text-[var(--text-primary)]">
                        {task.type}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={task.status} />
                      </td>
                      <td className="py-3 px-4 text-[var(--text-secondary)] max-w-md truncate">
                        {task.summary || '—'}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-xs text-[var(--text-secondary)]">
                        {task.progress_pct}%
                      </td>
                      <td className="py-3 px-4 tabular-nums text-xs text-[var(--text-secondary)]">
                        {formatDuration(task.started_at, task.finished_at)}
                      </td>
                      <td className="py-3 px-4 text-xs text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(task.created_at).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!isTerminal && (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={cancellingId === task.id}
                            onClick={(e) => void handleCancel(e, task.id)}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancel
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

export function TaskDetailsPage({
  taskId,
  onBack,
  onOpenChat,
}: {
  taskId: string;
  onBack: () => void;
  onOpenChat?: (chatId: string) => void;
}) {
  const { pushToast } = useToast();
  const [task, setTask] = useState<TaskRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);

  const loadDetails = useCallback(async () => {
    try {
      const data = await apiRequest<TaskRecord>(`/v1/tasks/${taskId}`);
      setTask(data);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to load task details',
      });
    } finally {
      setLoading(false);
    }
  }, [taskId, pushToast]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    if (!task || TERMINAL_STATUSES.has(task.status)) return;

    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollCount = 0;

    const schedulePoll = () => {
      if (cancelled) return;
      const delay = pollCount < 5 ? 1000 : pollCount < 15 ? 3000 : 10000;
      pollCount += 1;
      pollTimer = setTimeout(async () => {
        await loadDetails();
        schedulePoll();
      }, delay);
    };

    const token = getAccessToken();
    let abortCtrl: AbortController | null = null;

    if (token) {
      abortCtrl = new AbortController();
      fetch(`/v1/tasks/${taskId}/events`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Requested-With': 'IntelliData-AI' },
        signal: abortCtrl.signal,
      })
        .then(async (res) => {
          if (!res.ok || !res.body) {
            schedulePoll();
            return;
          }
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          while (!cancelled) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            if (buf.includes('\n\n')) {
              await loadDetails();
              buf = '';
            }
          }
        })
        .catch(() => {
          if (!cancelled) schedulePoll();
        });
    } else {
      schedulePoll();
    }

    return () => {
      cancelled = true;
      abortCtrl?.abort();
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [task?.status, taskId, loadDetails]);

  async function handleCancel() {
    setCancelling(true);
    try {
      await apiRequest(`/v1/tasks/${taskId}/cancel`, { method: 'POST' });
      pushToast({ type: 'info', title: 'Task cancelled' });
      await loadDetails();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not cancel task',
      });
    } finally {
      setCancelling(false);
    }
  }

  function copyCorrelation() {
    if (!task) return;
    void navigator.clipboard.writeText(task.correlation_id);
    pushToast({ type: 'info', title: 'Correlation ID copied' });
  }

  if (loading) {
    return (
      <Card className="p-6 space-y-3">
        <Skeleton className="h-6 w-1/4" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }
  if (!task) {
    return (
      <EmptyState
        icon={Activity}
        title="Task not found"
        description="This task may have been removed or belongs to another workspace."
        action={
          <Button variant="secondary" onClick={onBack}>
            Back to Tasks
          </Button>
        }
      />
    );
  }

  const isTerminal = TERMINAL_STATUSES.has(task.status);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="w-4 h-4" />
            Tasks
          </Button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-bold text-[var(--text-primary)] font-mono">{task.type}</h1>
              <StatusBadge status={task.status} />
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono">{task.id}</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          {task.chat_id && onOpenChat && (
            <Button variant="secondary" size="sm" onClick={() => onOpenChat(task.chat_id!)}>
              Open Chat
            </Button>
          )}
          {!isTerminal && (
            <Button variant="danger" size="sm" loading={cancelling} onClick={() => void handleCancel()}>
              <XCircle className="w-4 h-4" />
              Cancel Task
            </Button>
          )}
        </div>
      </div>

      {task.error_message && (
        <div className="rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/8 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[var(--status-danger)] shrink-0 mt-0.5" />
          <div className="text-sm">
            <div className="font-semibold text-[var(--text-primary)]">
              Task error ({task.error_code ?? 'error'})
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{task.error_message}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Progress</div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)] mt-1">
            {task.progress_pct}%
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Duration</div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)] mt-1">
            {formatDuration(task.started_at, task.finished_at)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Queue</div>
          <div className="text-lg font-semibold font-mono text-[var(--text-primary)] mt-1">
            {task.queue}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">Correlation ID</div>
          <button
            type="button"
            onClick={copyCorrelation}
            className="mt-1 inline-flex items-center gap-1.5 text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span className="truncate max-w-[160px]">{task.correlation_id}</span>
            <Copy className="w-3.5 h-3.5 shrink-0" />
          </button>
        </Card>
      </div>

      <Card className="p-6">
        <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-4">Execution Timeline</h2>
        <div className="space-y-3">
          {(task.events ?? []).map((ev) => (
            <div
              key={ev.id}
              className="flex items-start justify-between gap-4 py-2.5 border-b last:border-b-0 border-[var(--border-subtle)]"
            >
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                  <span>{ev.from_status ? `${ev.from_status} → ${ev.to_status}` : ev.to_status}</span>
                </div>
                {typeof ev.detail.summary === 'string' && ev.detail.summary && (
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">{ev.detail.summary}</p>
                )}
              </div>
              <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">
                {new Date(ev.created_at).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
