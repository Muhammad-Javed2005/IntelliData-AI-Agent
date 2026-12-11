import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Table2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../ui/Button';

interface ResultRowsResponse {
  columns: Array<{ name: string; type: string }>;
  rows: Record<string, unknown>[];
  total_rows: number;
  offset: number;
  limit: number;
}

export function ResultViewer({
  artifactId,
  durationMs,
  format,
}: {
  artifactId: string;
  durationMs?: number;
  format?: string;
}) {
  const { pushToast } = useToast();
  const [data, setData] = useState<ResultRowsResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const limit = 25;

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ResultRowsResponse>(
        `/v1/results/${artifactId}/rows?offset=${offset}&limit=${limit}`
      );
      setData(res);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not load result rows',
      });
    } finally {
      setLoading(false);
    }
  }, [artifactId, offset, pushToast]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  async function handleDownload() {
    setDownloading(true);
    try {
      const res = await apiRequest<{ download_url: string }>(
        `/v1/results/${artifactId}/download-link`,
        { method: 'POST' }
      );
      const a = document.createElement('a');
      a.href = res.download_url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Download link could not be generated',
      });
    } finally {
      setDownloading(false);
    }
  }

  if (loading && !data) {
    return <div className="text-xs text-[var(--text-muted)] py-3">Loading result preview...</div>;
  }

  if (!data) return null;

  const totalPages = Math.max(1, Math.ceil(data.total_rows / limit));
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="px-4 py-2.5 bg-[var(--bg-secondary)]/60 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <Table2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span className="font-semibold text-[var(--text-primary)] tabular-nums">
            {data.total_rows.toLocaleString()} row(s)
          </span>
          {durationMs !== undefined && <span className="tabular-nums">• {durationMs} ms</span>}
          {format && <span className="uppercase font-mono">• {format}</span>}
        </div>
        <Button variant="secondary" size="sm" loading={downloading} onClick={() => void handleDownload()}>
          <Download className="w-3.5 h-3.5" />
          Export {(format ?? 'data').toUpperCase()}
        </Button>
      </div>

      {data.rows.length === 0 ? (
        <div className="p-6 text-center text-xs text-[var(--text-muted)]">
          Query returned 0 rows.
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[340px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-default)]">
              <tr>
                {data.columns.map((col) => (
                  <th
                    key={col.name}
                    className="py-2 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap font-mono"
                  >
                    {col.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {data.rows.map((row, idx) => (
                <tr key={idx} className="hover:bg-[var(--bg-secondary)]/40">
                  {data.columns.map((col) => {
                    const val = row[col.name];
                    return (
                      <td
                        key={col.name}
                        className="py-2 px-3 text-[var(--text-secondary)] whitespace-nowrap max-w-[260px] truncate tabular-nums"
                        title={val === null || val === undefined ? 'NULL' : String(val)}
                      >
                        {val === null || val === undefined ? (
                          <span className="italic text-[var(--text-muted)]">null</span>
                        ) : (
                          String(val)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.total_rows > limit && (
        <div className="px-4 py-2 border-t border-[var(--border-default)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <span className="tabular-nums">
            Page {currentPage} of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - limit))}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={offset + limit >= data.total_rows}
              onClick={() => setOffset(offset + limit)}
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
