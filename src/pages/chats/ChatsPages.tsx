import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Database,
  FileSpreadsheet,
  HelpCircle,
  MessageSquare,
  PanelRight,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiRequest, ApiClientError } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type {
  ChatMessage,
  ChatSession,
  DatasetSummary,
  DbConnection,
  SchemaSnapshot,
  TaskRecord,
} from '../../types/api';
import { WriteConfirmationDialog } from '../../components/chat/WriteConfirmationDialog';
import { ResultViewer } from '../../components/results/ResultViewer';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { CodeBlock } from '../../components/ui/CodeBlock';
import { ConsentCard } from '../../components/ui/ConsentCard';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input, Select } from '../../components/ui/FormControls';
import { StatusBadge } from '../../components/ui/StatusBadge';

export function ChatsListPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { pushToast } = useToast();
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadChats = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (includeArchived) qs.set('include_archived', 'true');
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ chats: ChatSession[] }>(`/v1/chats?${qs.toString()}`);
      setChats(res.chats);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to load chats',
      });
    } finally {
      setLoading(false);
    }
  }, [includeArchived, search, pushToast]);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  async function handleNewChat() {
    setCreating(true);
    try {
      const res = await apiRequest<{ chat: { id: string } }>('/v1/chats', {
        method: 'POST',
        body: JSON.stringify({ title: 'New Analysis' }),
      });
      onNavigate(`/chats/${res.chat.id}`);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not create chat',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleArchive(e: React.MouseEvent, chat: ChatSession) {
    e.stopPropagation();
    try {
      await apiRequest(`/v1/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: !chat.archived_at }),
      });
      pushToast({ type: 'info', title: chat.archived_at ? 'Chat restored' : 'Chat archived' });
      await loadChats();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not update chat',
      });
    }
  }

  async function handleDelete(e: React.MouseEvent, chatId: string) {
    e.stopPropagation();
    try {
      await apiRequest(`/v1/chats/${chatId}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Chat deleted' });
      await loadChats();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not delete chat',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">Chats</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Natural-language SQL querying and declarative dataset ETL workspaces.
          </p>
        </div>
        <Button loading={creating} onClick={() => void handleNewChat()}>
          <Plus className="w-4 h-4" />
          New Chat
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            placeholder="Search chat titles..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="rounded border-[var(--border-default)]"
          />
          Show archived chats
        </label>
      </div>

      {loading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </Card>
      ) : chats.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="No chat sessions found"
          description="Create a chat and attach any SQL connection or uploaded dataset to begin."
          action={
            <Button onClick={() => void handleNewChat()}>
              <Plus className="w-4 h-4" />
              Create First Chat
            </Button>
          }
        />
      ) : (
        <Card className="divide-y divide-[var(--border-subtle)] overflow-hidden">
          {chats.map((chat) => (
            <div
              key={chat.id}
              onClick={() => onNavigate(`/chats/${chat.id}`)}
              className="p-4 flex items-center justify-between gap-4 hover:bg-[var(--bg-secondary)]/50 cursor-pointer transition-colors"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
                    {chat.title}
                  </span>
                  {chat.archived_at && (
                    <span className="text-[11px] text-[var(--text-muted)]">(Archived)</span>
                  )}
                </div>
                <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                  {chat.last_message_preview || 'No messages yet'}
                </p>
                <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--text-muted)]">
                  <span>Source: {chat.source_name || 'None'}</span>
                  <span>Updated {new Date(chat.updated_at).toLocaleString()}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {chat.last_task_status && <StatusBadge status={chat.last_task_status} />}
                <Button
                  variant="ghost"
                  size="icon"
                  title={chat.archived_at ? 'Restore chat' : 'Archive chat'}
                  onClick={(e) => void handleArchive(e, chat)}
                >
                  <Archive className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Delete chat"
                  onClick={(e) => void handleDelete(e, chat.id)}
                >
                  <Trash2 className="w-4 h-4 text-[var(--status-danger)]" />
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

export function ChatWorkspacePage({
  chatId,
  onNavigate,
}: {
  chatId: string;
  onNavigate: (path: string) => void;
}) {
  const { pushToast } = useToast();
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [schemaSnap, setSchemaSnap] = useState<SchemaSnapshot | null>(null);
  const [activeDatasetDetail, setActiveDatasetDetail] = useState<DatasetSummary | null>(null);
  const [activeTask, setActiveTask] = useState<TaskRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<{
    content: string;
    clarificationTaskId?: string;
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmProposalId, setConfirmProposalId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const [chatRes, connRes, dsRes, tasksRes] = await Promise.all([
        apiRequest<{ chat: ChatSession; messages: ChatMessage[] }>(`/v1/chats/${chatId}`),
        apiRequest<{ connections: DbConnection[] }>('/v1/connections'),
        apiRequest<{ datasets: DatasetSummary[] }>('/v1/datasets'),
        apiRequest<{ items: TaskRecord[] }>(`/v1/tasks?chat_id=${chatId}&limit=5`),
      ]);
      setChat(chatRes.chat);
      setMessages(chatRes.messages);
      setConnections(connRes.connections);
      setDatasets(dsRes.datasets);

      const running = tasksRes.items.find((t) =>
        ['queued', 'running'].includes(t.status)
      );
      setActiveTask(running ?? null);

      if (chatRes.chat.active_connection_id) {
        try {
          const detail = await apiRequest<{ latest_snapshot: SchemaSnapshot | null }>(
            `/v1/connections/${chatRes.chat.active_connection_id}`
          );
          setSchemaSnap(detail.latest_snapshot);
        } catch {
          setSchemaSnap(null);
        }
        setActiveDatasetDetail(null);
      } else if (chatRes.chat.active_dataset_id) {
        try {
          const dsDetail = await apiRequest<{ dataset: DatasetSummary }>(
            `/v1/datasets/${chatRes.chat.active_dataset_id}`
          );
          setActiveDatasetDetail(dsDetail.dataset);
        } catch {
          setActiveDatasetDetail(null);
        }
        setSchemaSnap(null);
      } else {
        setSchemaSnap(null);
        setActiveDatasetDetail(null);
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not load chat workspace',
      });
    } finally {
      setLoading(false);
    }
  }, [chatId, pushToast]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Poll while a task is actively queued/running in this chat
  useEffect(() => {
    if (!activeTask) return;
    const timer = setInterval(() => {
      void loadWorkspace();
    }, 1500);
    return () => clearInterval(timer);
  }, [activeTask, loadWorkspace]);

  async function handleSwitchSource(val: string) {
    if (!val) {
      await apiRequest(`/v1/chats/${chatId}/active-connection`, {
        method: 'PUT',
        body: JSON.stringify({ connection_id: null, dataset_id: null }),
      });
      await loadWorkspace();
      return;
    }
    const [kind, id] = val.split(':');
    try {
      await apiRequest(`/v1/chats/${chatId}/active-connection`, {
        method: 'PUT',
        body: JSON.stringify(
          kind === 'conn'
            ? { connection_id: id, dataset_id: null }
            : { connection_id: null, dataset_id: id }
        ),
      });
      pushToast({ type: 'info', title: 'Active data source updated' });
      await loadWorkspace();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Cannot switch source right now',
      });
    }
  }

  async function submitPrompt(contentText: string, clarificationTaskId?: string) {
    if (!contentText.trim()) return;
    setSending(true);
    try {
      await apiRequest(`/v1/chats/${chatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: contentText.trim(),
          ...(clarificationTaskId ? { clarification_task_id: clarificationTaskId } : {}),
        }),
      });
      setPrompt('');
      setNeedsConsent(false);
      setPendingPrompt(null);
      await loadWorkspace();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'consent.required') {
        setNeedsConsent(true);
        setPendingPrompt({ content: contentText.trim(), clarificationTaskId });
      } else {
        pushToast({
          type: 'error',
          title: err instanceof Error ? err.message : 'Could not send prompt',
        });
      }
    } finally {
      setSending(false);
    }
  }

  async function handleCancelActiveTask() {
    if (!activeTask) return;
    try {
      await apiRequest(`/v1/tasks/${activeTask.id}/cancel`, { method: 'POST' });
      pushToast({ type: 'info', title: 'Task cancelled' });
      await loadWorkspace();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not cancel task',
      });
    }
  }

  if (loading) {
    return (
      <Card className="p-6 space-y-4">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-64 w-full" />
      </Card>
    );
  }

  if (!chat) {
    return (
      <EmptyState
        icon={MessageSquare}
        title="Chat not found"
        description="This chat session does not exist or belongs to another account."
        action={<Button onClick={() => onNavigate('/chats')}>Back to Chats</Button>}
      />
    );
  }

  const currentSourceValue = chat.active_connection_id
    ? `conn:${chat.active_connection_id}`
    : chat.active_dataset_id
      ? `ds:${chat.active_dataset_id}`
      : '';

  const isLocked = Boolean(activeTask);

  return (
    <div className="flex flex-col h-[calc(100vh-140px)] min-h-[540px] gap-4">
      {/* Workspace Header */}
      <Card className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h1 className="text-base font-bold text-[var(--text-primary)] truncate">{chat.title}</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {chat.active_connection_id
              ? 'SQL Analytics Mode'
              : chat.active_dataset_id
                ? 'Declarative ETL Mode'
                : 'Select a database connection or dataset'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-64">
            <Select
              aria-label="Active data source"
              value={currentSourceValue}
              disabled={isLocked}
              onChange={(e) => void handleSwitchSource(e.target.value)}
            >
              <option value="">Select data source...</option>
              {connections.length > 0 && (
                <optgroup label="Database Connections">
                  {connections.map((c) => (
                    <option key={c.id} value={`conn:${c.id}`}>
                      DB: {c.name} ({c.db_type})
                    </option>
                  ))}
                </optgroup>
              )}
              {datasets.length > 0 && (
                <optgroup label="Uploaded Datasets">
                  {datasets.map((d) => (
                    <option key={d.id} value={`ds:${d.id}`}>
                      Dataset: {d.name} ({d.row_count.toLocaleString()} rows)
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <PanelRight className="w-4 h-4" />
            Schema / Context
          </Button>
        </div>
      </Card>

      {/* Main Split: Thread + Optional Context Drawer */}
      <div className="flex-1 min-h-0 flex gap-4">
        <div className="flex-1 min-w-0 flex flex-col bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-2xl overflow-hidden">
          {/* Messages Thread */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-10">
                <div className="w-12 h-12 rounded-2xl bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] flex items-center justify-center mb-4">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Ask a question about your data
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                  {chat.active_connection_id
                    ? 'Ask for aggregations, filtered tables, joins across discovered tables, or schema explanations.'
                    : chat.active_dataset_id
                      ? 'Describe cleanup, filtering, derived columns, grouping, or CSV/JSON/Excel exports.'
                      : 'Choose a database connection or dataset above to get started.'}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.message_type === 'system') {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <span className="text-[11px] text-[var(--text-muted)] px-3 py-1 rounded-full bg-[var(--bg-secondary)]">
                        {msg.content}
                      </span>
                    </div>
                  );
                }

                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[78%] rounded-2xl rounded-tr-sm px-4 py-3 bg-[var(--accent-primary)] text-white text-sm leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const artifactId =
                  typeof msg.metadata?.artifact_id === 'string' ? msg.metadata.artifact_id : null;
                const proposalId =
                  typeof msg.metadata?.proposal_id === 'string' ? msg.metadata.proposal_id : null;
                const sqlText =
                  typeof msg.metadata?.sql_text === 'string' ? msg.metadata.sql_text : null;
                const options = Array.isArray(msg.metadata?.options)
                  ? (msg.metadata.options as string[])
                  : [];

                return (
                  <div key={msg.id} className="flex justify-start">
                    <div className="max-w-[92%] w-full space-y-3">
                      <div className="rounded-2xl rounded-tl-sm border border-[var(--border-default)] bg-[var(--bg-elevated)] p-4 text-sm text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                        {msg.message_type === 'clarification' && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--status-warning)] mb-1.5">
                            <HelpCircle className="w-3.5 h-3.5" />
                            Clarification Needed
                          </div>
                        )}
                        {msg.message_type === 'proposal' && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--status-warning)] mb-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Write Confirmation Required
                          </div>
                        )}
                        <p>{msg.content}</p>

                        {msg.message_type === 'clarification' && options.length > 0 && msg.task_id && (
                          <div className="flex flex-wrap gap-2 mt-3">
                            {options.map((opt) => (
                              <Button
                                key={opt}
                                variant="secondary"
                                size="sm"
                                disabled={isLocked || sending}
                                onClick={() => void submitPrompt(opt, msg.task_id!)}
                              >
                                {opt}
                              </Button>
                            ))}
                          </div>
                        )}

                        {msg.message_type === 'proposal' && proposalId && (
                          <div className="mt-3">
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => setConfirmProposalId(proposalId)}
                            >
                              Review &amp; Confirm SQL Write
                            </Button>
                          </div>
                        )}
                      </div>

                      {sqlText && <CodeBlock code={sqlText} language="sql" />}

                      {artifactId && <ResultViewer artifactId={artifactId} />}
                    </div>
                  </div>
                );
              })
            )}

            {needsConsent && (
              <ConsentCard
                onGranted={() => {
                  setNeedsConsent(false);
                  if (pendingPrompt) {
                    void submitPrompt(pendingPrompt.content, pendingPrompt.clarificationTaskId);
                  }
                }}
                onCancel={() => {
                  setNeedsConsent(false);
                  setPendingPrompt(null);
                }}
                onOpenSettings={() => onNavigate('/settings')}
              />
            )}

            <div ref={bottomRef} />
          </div>

          {/* Active Task Bar + Composer */}
          <div className="border-t border-[var(--border-default)] bg-[var(--bg-elevated)] p-3 sm:p-4 space-y-2.5">
            {activeTask && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--bg-secondary)] text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <StatusBadge status={activeTask.status} />
                  <span className="text-[var(--text-secondary)] truncate">
                    {activeTask.summary || 'Processing request...'}
                  </span>
                </div>
                <Button variant="ghost" size="sm" onClick={() => void handleCancelActiveTask()}>
                  <XCircle className="w-3.5 h-3.5" />
                  Cancel
                </Button>
              </div>
            )}

            <form
              className="flex items-end gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!isLocked && !sending) {
                  void submitPrompt(prompt);
                }
              }}
            >
              <textarea
                rows={2}
                value={prompt}
                disabled={isLocked || sending || !currentSourceValue}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!isLocked && !sending && prompt.trim() && currentSourceValue) {
                      void submitPrompt(prompt);
                    }
                  }
                }}
                placeholder={
                  !currentSourceValue
                    ? 'Select a database connection or dataset above first...'
                    : isLocked
                      ? 'Waiting for active task to finish...'
                      : 'Ask a question or describe a dataset transform (Shift+Enter for new line)...'
                }
                className="flex-1 resize-none rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40 disabled:opacity-60"
              />
              <Button
                type="submit"
                loading={sending}
                disabled={isLocked || !prompt.trim() || !currentSourceValue}
              >
                <Send className="w-4 h-4" />
                Send
              </Button>
            </form>
          </div>
        </div>

        {/* Context Drawer */}
        {drawerOpen && (
          <Card className="w-80 shrink-0 p-4 overflow-y-auto hidden lg:block">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-3">
              Active Source Context
            </h2>
            {schemaSnap ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <Database className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>
                    Snapshot v{schemaSnap.version} • {schemaSnap.object_count} objects
                  </span>
                </div>
                {schemaSnap.objects.map((obj) => (
                  <div
                    key={`${obj.schema_name}.${obj.name}`}
                    className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/60 border border-[var(--border-subtle)]"
                  >
                    <div className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                      {obj.name}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {obj.columns.slice(0, 12).map((col) => (
                        <div
                          key={col.name}
                          className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]"
                        >
                          <span className="font-mono truncate">{col.name}</span>
                          <span className="text-[var(--text-muted)]">{col.data_type}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : activeDatasetDetail?.profile ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>
                    {activeDatasetDetail.row_count.toLocaleString()} rows •{' '}
                    {activeDatasetDetail.column_count} cols
                  </span>
                </div>
                <div className="space-y-1.5">
                  {activeDatasetDetail.profile.columns.map((col) => (
                    <div
                      key={col.name}
                      className="p-2 rounded-lg bg-[var(--bg-secondary)]/60 flex items-center justify-between text-xs"
                    >
                      <span className="font-mono text-[var(--text-primary)] truncate">{col.name}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">{col.inferred_type}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">
                Attach a database connection or dataset to inspect its columns here.
              </p>
            )}
          </Card>
        )}
      </div>

      <WriteConfirmationDialog
        proposalId={confirmProposalId}
        open={Boolean(confirmProposalId)}
        onClose={() => setConfirmProposalId(null)}
        onResolved={() => void loadWorkspace()}
      />
    </div>
  );
}
