import React, { useEffect, useState } from 'react';
import { ShieldAlert, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type { SqlProposal } from '../../types/api';
import { Button } from '../ui/Button';
import { CodeBlock } from '../ui/CodeBlock';
import { Dialog } from '../ui/Dialog';

interface WriteConfirmationDialogProps {
  proposalId: string | null;
  open: boolean;
  onClose: () => void;
  onResolved: () => void;
}

export function WriteConfirmationDialog({
  proposalId,
  open,
  onClose,
  onResolved,
}: WriteConfirmationDialogProps) {
  const { pushToast } = useToast();
  const [proposal, setProposal] = useState<SqlProposal | null>(null);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !proposalId) return;
    setLoading(true);
    apiRequest<{ proposal: SqlProposal }>(`/v1/proposals/${proposalId}`)
      .then((res) => setProposal(res.proposal))
      .catch((err) => {
        pushToast({
          type: 'error',
          title: err instanceof Error ? err.message : 'Failed to load SQL proposal',
        });
      })
      .finally(() => setLoading(false));
  }, [open, proposalId, pushToast]);

  useEffect(() => {
    if (!proposal || !open) return;
    const updateTimer = () => {
      const rem = Math.max(0, Math.floor((new Date(proposal.expires_at).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    updateTimer();
    const id = setInterval(updateTimer, 1000);
    return () => clearInterval(id);
  }, [proposal, open]);

  async function handleConfirm() {
    if (!proposal) return;
    setActing(true);
    try {
      const res = await apiRequest<{ affected_rows: number }>(`/v1/proposals/${proposal.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ sql_hash: proposal.sql_hash }),
      });
      pushToast({
        type: 'success',
        title: `Write committed (${res.affected_rows} row(s) affected)`,
      });
      onResolved();
      onClose();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Write execution failed',
      });
    } finally {
      setActing(false);
    }
  }

  async function handleReject() {
    if (!proposal) return;
    setActing(true);
    try {
      await apiRequest(`/v1/proposals/${proposal.id}/reject`, { method: 'POST' });
      pushToast({ type: 'info', title: 'Write proposal rejected' });
      onResolved();
      onClose();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not reject proposal',
      });
    } finally {
      setActing(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Confirm Database Write Operation"
      description="Inspect the exact SQL statement, affected objects, and hash fingerprint before committing."
      maxWidthClass="max-w-2xl"
    >
      {/* Prevent accidental Enter-key confirmation */}
      <div
        className="space-y-4"
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
      >
        {loading || !proposal ? (
          <p className="text-sm text-[var(--text-secondary)]">Loading SQL write proposal...</p>
        ) : (
          <>
            <div className="rounded-xl border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 p-3.5 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
              <div className="text-xs text-[var(--text-primary)] space-y-1">
                <div className="font-semibold">
                  {proposal.statement_type.toUpperCase()} operation ({proposal.risk_level.toUpperCase()} risk)
                </div>
                <p className="text-[var(--text-secondary)]">{proposal.explanation}</p>
              </div>
            </div>

            <CodeBlock code={proposal.sql_text} language={proposal.dialect} />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]">
                <div className="text-[var(--text-muted)]">Target Objects</div>
                <div className="font-mono font-medium text-[var(--text-primary)] mt-0.5 truncate">
                  {proposal.target_objects.join(', ') || '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]">
                <div className="text-[var(--text-muted)]">Est. Affected Rows</div>
                <div className="font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {proposal.estimated_rows !== null ? proposal.estimated_rows.toLocaleString() : 'Unknown'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]">
                <div className="text-[var(--text-muted)]">Schema Snapshot</div>
                <div className="font-mono text-[var(--text-primary)] mt-0.5">
                  v{proposal.snapshot_version}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]">
                <div className="text-[var(--text-muted)]">Expires In</div>
                <div className="font-mono tabular-nums text-[var(--text-primary)] mt-0.5">
                  {secondsLeft !== null ? `${secondsLeft}s` : '—'}
                </div>
              </div>
            </div>

            <div className="text-[11px] font-mono text-[var(--text-muted)] break-all">
              SHA-256: {proposal.sql_hash}
            </div>

            {secondsLeft === 0 && (
              <div className="flex items-center gap-2 text-xs text-[var(--status-danger)]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>This proposal has expired and can no longer be confirmed.</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border-default)]">
              <Button
                type="button"
                variant="secondary"
                disabled={acting || proposal.status !== 'pending'}
                onClick={() => void handleReject()}
              >
                Reject
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={acting}
                disabled={proposal.status !== 'pending' || secondsLeft === 0}
                onClick={() => void handleConfirm()}
              >
                Confirm & Execute Write
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
