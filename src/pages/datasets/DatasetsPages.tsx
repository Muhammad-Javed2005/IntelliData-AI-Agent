import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Pause,
  Play,
  X,
  Download,
  Trash2,
  MessageSquare,
  AlertTriangle,
  Search,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest, ApiClientError, getAccessToken } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type { DatasetSummary } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, ProgressBar, Skeleton } from '../../components/ui/Feedback';
import { Input, Select } from '../../components/ui/FormControls';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatasetsListPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { pushToast } = useToast();
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ datasets: DatasetSummary[] }>('/v1/datasets');
      setDatasets(res.datasets);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to load datasets',
        message: err instanceof ApiClientError ? err.message : 'Network error',
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownload = async (fileId: string) => {
    try {
      const res = await apiRequest<{ download_url: string }>(`/v1/files/${fileId}/download-link`, {
        method: 'POST',
      });
      const link = document.createElement('a');
      link.href = res.download_url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Download failed',
        message: err instanceof ApiClientError ? err.message : 'Unable to generate link',
      });
    }
  };

  const handleDelete = async (ds: DatasetSummary) => {
    try {
      await apiRequest(`/v1/files/${ds.file_id}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Dataset deleted' });
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Delete failed',
        message: err instanceof ApiClientError ? err.message : 'Unable to delete dataset',
      });
    }
  };

  const handleUseInChat = async (ds: DatasetSummary) => {
    try {
      const created = await apiRequest<{ chat: { id: string } }>('/v1/chats', {
        method: 'POST',
        body: JSON.stringify({
          title: `ETL: ${ds.name}`,
          active_dataset_id: ds.id,
        }),
      });
      onNavigate(`/chats/${created.chat.id}`);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Could not open chat',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    }
  };

  const filtered = datasets.filter(
    (d) =>
      d.name.toLowerCase().includes(search.toLowerCase()) ||
      d.file_ext.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-[36px] text-[var(--text-primary)]">
            Datasets
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Upload CSV, JSON, or Excel files for profiling and declarative ETL transformations.
          </p>
        </div>
        <Button onClick={() => onNavigate('/datasets/upload')}>
          <Upload className="w-4 h-4" />
          <span>Upload Dataset</span>
        </Button>
      </div>

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search datasets..."
          className="pl-9"
        />
      </div>

      {loading ? (
        <Card>
          <Skeleton className="h-10 w-full mb-3" />
          <Skeleton className="h-10 w-full mb-3" />
          <Skeleton className="h-10 w-full" />
        </Card>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title={search ? 'No matching datasets' : 'No datasets uploaded'}
          description="Upload a CSV, JSON array, or Excel (.xlsx) file to inspect its schema profile and transform it with AI."
          action={
            !search ? (
              <Button onClick={() => onNavigate('/datasets/upload')}>Upload Dataset</Button>
            ) : undefined
          }
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                  <th className="py-3 px-4 font-semibold">Dataset</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold text-right">Rows</th>
                  <th className="py-3 px-4 font-semibold text-right">Columns</th>
                  <th className="py-3 px-4 font-semibold text-right">Size</th>
                  <th className="py-3 px-4 font-semibold">Uploaded</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {filtered.map((ds) => (
                  <tr key={ds.id} className="hover:bg-[var(--bg-secondary)]/50 transition-colors">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onNavigate(`/datasets/${ds.id}`)}
                        className="font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] text-left"
                      >
                        {ds.name}
                      </button>
                      {ds.warnings.length > 0 && (
                        <p className="text-[11px] text-[var(--status-warning)] mt-0.5">
                          {ds.warnings.length} header/type notice
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[var(--text-secondary)]">
                      {ds.file_ext.replace('.', '').toUpperCase()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {ds.row_count.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {ds.column_count}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                      {formatBytes(ds.size_bytes)}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)] tabular-nums">
                      {new Date(ds.created_at).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => handleUseInChat(ds)}>
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Use in chat</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Download ${ds.name}`}
                          onClick={() => handleDownload(ds.file_id)}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${ds.name}`}
                          onClick={() => handleDelete(ds)}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

export function UploadDatasetPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);

  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [status, setStatus] = useState<
    'idle' | 'uploading' | 'paused' | 'completed' | 'failed' | 'cancelled'
  >('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [chunkSize, setChunkSize] = useState(2097152);
  const [totalParts, setTotalParts] = useState(1);

  const uploadPartsFrom = async (
    file: File,
    sid: string,
    cSize: number,
    tParts: number,
    alreadyUploaded: Set<number>
  ) => {
    for (let part = 1; part <= tParts; part++) {
      if (cancelledRef.current) {
        setStatus('cancelled');
        return;
      }
      if (pausedRef.current) {
        setStatus('paused');
        return;
      }
      if (alreadyUploaded.has(part)) {
        setProgress(Math.round((part / tParts) * 100));
        continue;
      }
      const start = (part - 1) * cSize;
      const end = Math.min(file.size, start + cSize);
      const blob = file.slice(start, end);

      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Requested-With': 'IntelliData-AI',
      };
      const tok = getAccessToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;

      const res = await fetch(`/v1/uploads/${sid}/parts/${part}`, {
        method: 'PUT',
        credentials: 'include',
        headers,
        body: blob,
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: { message: string } } | null;
        throw new Error(errJson?.error?.message || 'Part upload failed.');
      }
      setProgress(Math.round((part / tParts) * 100));
    }

    if (cancelledRef.current) {
      setStatus('cancelled');
      return;
    }

    const completed = await apiRequest<{ dataset?: { id: string } | null }>(
      `/v1/uploads/${sid}/complete`,
      { method: 'POST' }
    );
    setStatus('completed');
    pushToast({ type: 'success', title: 'Upload & profiling complete' });
    if (completed.dataset?.id) {
      onNavigate(`/datasets/${completed.dataset.id}`);
    } else {
      onNavigate('/datasets');
    }
  };

  const startUpload = async (file: File) => {
    setSelectedFile(file);
    setError(null);
    setProgress(0);
    pausedRef.current = false;
    cancelledRef.current = false;
    setStatus('uploading');

    try {
      const session = await apiRequest<{
        session_id: string;
        chunk_size: number;
        total_parts: number;
        uploaded_parts: number[];
      }>('/v1/uploads', {
        method: 'POST',
        body: JSON.stringify({
          file_name: file.name,
          size_bytes: file.size,
          content_type: file.type || 'application/octet-stream',
        }),
      });
      setSessionId(session.session_id);
      setChunkSize(session.chunk_size);
      setTotalParts(session.total_parts);
      await uploadPartsFrom(
        file,
        session.session_id,
        session.chunk_size,
        session.total_parts,
        new Set(session.uploaded_parts)
      );
    } catch (err) {
      setStatus('failed');
      setError(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const handleResume = async () => {
    if (!selectedFile || !sessionId) return;
    pausedRef.current = false;
    setStatus('uploading');
    setError(null);
    try {
      const info = await apiRequest<{ uploaded_parts: number[] }>(`/v1/uploads/${sessionId}`);
      await uploadPartsFrom(
        selectedFile,
        sessionId,
        chunkSize,
        totalParts,
        new Set(info.uploaded_parts)
      );
    } catch (err) {
      setStatus('failed');
      setError(err instanceof Error ? err.message : 'Resume failed.');
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-[28px] font-bold leading-[36px] text-[var(--text-primary)]">
          Upload Dataset
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Supported formats: CSV, JSON (top-level record array), Excel (.xlsx), or SQLite (.db). Max 100 MB.
        </p>
      </div>

      <Card padding="large" className="space-y-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void startUpload(f);
          }}
          className={`rounded-[12px] border-2 border-dashed p-10 text-center transition-colors ${
            dragOver
              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/5'
              : 'border-[var(--border-default)] bg-[var(--bg-secondary)]/50'
          }`}
        >
          <div className="w-12 h-12 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] flex items-center justify-center mx-auto mb-3 text-[var(--accent-primary)]">
            <Upload className="w-5 h-5" />
          </div>
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            Drag and drop your file here, or browse from your computer
          </p>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Chunked resumable transfer · Automatic structural validation and profiling
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,.xlsx,.db,.sqlite"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void startUpload(f);
            }}
          />
          <Button
            variant="outline"
            className="mt-4"
            disabled={status === 'uploading'}
            onClick={() => fileInputRef.current?.click()}
          >
            Browse Files
          </Button>
        </div>

        {selectedFile && (
          <div className="p-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)]/40 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {selectedFile.name}
                </p>
                <p className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                  {formatBytes(selectedFile.size)} · Status: {status}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {status === 'uploading' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      pausedRef.current = true;
                    }}
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </Button>
                )}
                {status === 'paused' && (
                  <Button size="sm" onClick={handleResume}>
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </Button>
                )}
                {(status === 'uploading' || status === 'paused') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      cancelledRef.current = true;
                      setStatus('cancelled');
                    }}
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </Button>
                )}
              </div>
            </div>
            <ProgressBar value={progress} label="Upload & verification progress" />
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg border border-red-300/70 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-[var(--status-danger)]"
          >
            {error}
          </div>
        )}

        {status === 'completed' && (
          <div className="p-3.5 rounded-lg border border-emerald-300/70 dark:border-emerald-700/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-[var(--status-success)] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Dataset uploaded and profiled successfully.</span>
          </div>
        )}
      </Card>
    </div>
  );
}

export function DatasetDetailsPage({
  datasetId,
  onNavigate,
}: {
  datasetId: string;
  onNavigate: (path: string) => void;
}) {
  const { pushToast } = useToast();
  const [dataset, setDataset] = useState<DatasetSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [switchingSheet, setSwitchingSheet] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ dataset: DatasetSummary }>(`/v1/datasets/${datasetId}`);
      setDataset(res.dataset);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Dataset unavailable',
        message: err instanceof ApiClientError ? err.message : 'Not found',
      });
    } finally {
      setLoading(false);
    }
  }, [datasetId, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleWorksheetChange = async (sheet: string) => {
    setSwitchingSheet(true);
    try {
      const res = await apiRequest<{ dataset: DatasetSummary }>(
        `/v1/datasets/${datasetId}/worksheet`,
        {
          method: 'POST',
          body: JSON.stringify({ worksheet: sheet }),
        }
      );
      setDataset(res.dataset);
      pushToast({ type: 'success', title: `Switched to worksheet "${sheet}"` });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to switch worksheet',
        message: err instanceof ApiClientError ? err.message : 'Error',
      });
    } finally {
      setSwitchingSheet(false);
    }
  };

  const handleUseInChat = async () => {
    if (!dataset) return;
    const created = await apiRequest<{ chat: { id: string } }>('/v1/chats', {
      method: 'POST',
      body: JSON.stringify({
        title: `ETL: ${dataset.name}`,
        active_dataset_id: dataset.id,
      }),
    });
    onNavigate(`/chats/${created.chat.id}`);
  };

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-7 w-56 mb-4" />
        <Skeleton className="h-48 w-full" />
      </Card>
    );
  }

  if (!dataset) {
    return (
      <EmptyState
        icon={FileSpreadsheet}
        title="Dataset not found"
        description="The requested dataset does not exist or has expired."
        action={<Button onClick={() => onNavigate('/datasets')}>Back to Datasets</Button>}
      />
    );
  }

  const columns = dataset.profile?.columns ?? [];
  const previewRows = dataset.profile?.preview_rows ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold text-[var(--text-primary)]">{dataset.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
            <span className="font-mono">{dataset.file_ext.replace('.', '').toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>{dataset.row_count.toLocaleString()} rows</span>
            <span aria-hidden="true">·</span>
            <span>{dataset.column_count} columns</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(dataset.size_bytes)}</span>
            <span aria-hidden="true">·</span>
            <span>Expires {new Date(dataset.expires_at).toLocaleDateString()}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {dataset.available_worksheets.length > 1 && (
            <div className="w-48">
              <Select
                aria-label="Select Excel worksheet"
                value={dataset.worksheet}
                disabled={switchingSheet}
                onChange={(e) => handleWorksheetChange(e.target.value)}
              >
                {dataset.available_worksheets.map((ws) => (
                  <option key={ws} value={ws}>
                    Sheet: {ws}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <Button onClick={handleUseInChat}>
            <MessageSquare className="w-4 h-4" />
            <span>Use in Chat</span>
          </Button>
        </div>
      </div>

      {dataset.warnings.length > 0 && (
        <Card variant="warning" padding="compact">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Dataset structure warnings
              </p>
              <ul className="text-xs text-[var(--text-secondary)] list-disc pl-4 space-y-0.5">
                {dataset.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      <Card padding="none" className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)]">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Column Profile</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                <th className="py-2.5 px-4 font-semibold">Column</th>
                <th className="py-2.5 px-4 font-semibold">Inferred Type</th>
                <th className="py-3 px-4 font-semibold text-right">Null %</th>
                <th className="py-2.5 px-4 font-semibold text-right">Distinct Estimate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {columns.map((c) => (
                <tr key={c.name} className="hover:bg-[var(--bg-secondary)]/50">
                  <td className="py-2.5 px-4 font-mono text-[var(--text-primary)]">{c.name}</td>
                  <td className="py-2.5 px-4 font-mono text-[var(--text-secondary)]">
                    {c.inferred_type}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {c.null_pct}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {c.distinct_estimate.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Data Preview (First {previewRows.length} rows)
          </h2>
        </div>
        <div className="overflow-x-auto max-h-[460px]">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-[var(--bg-secondary)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
              <tr>
                {columns.map((c) => (
                  <th key={c.name} className="py-2.5 px-4 font-semibold font-mono whitespace-nowrap">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {previewRows.map((row, idx) => (
                <tr key={idx} className="hover:bg-[var(--bg-secondary)]/50">
                  {columns.map((c) => {
                    const raw = row[c.name];
                    const str = raw === null || raw === undefined ? 'null' : String(raw);
                    const clipped = str.length > 200 ? `${str.slice(0, 197)}...` : str;
                    return (
                      <td
                        key={c.name}
                        title={str.length > 200 ? str : undefined}
                        className={`py-2 px-4 whitespace-nowrap font-mono text-xs ${
                          raw === null || raw === undefined
                            ? 'text-[var(--text-muted)] italic'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {clipped}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
