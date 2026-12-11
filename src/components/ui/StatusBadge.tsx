import React from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  AlertTriangle,
  XCircle,
  Ban,
  HelpCircle,
  ShieldAlert,
} from 'lucide-react';
import type { ConnectionStatus, TaskStatus } from '../../types/api';

type AnyStatus = TaskStatus | ConnectionStatus | 'active' | 'suspended' | 'deactivated';

const STATUS_MAP: Record<
  AnyStatus,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  queued: { label: 'Queued', colorClass: 'text-[var(--text-secondary)]', Icon: Clock },
  running: { label: 'Running', colorClass: 'text-[var(--status-info)]', Icon: Loader2 },
  awaiting_clarification: {
    label: 'Awaiting clarification',
    colorClass: 'text-[var(--status-warning)]',
    Icon: HelpCircle,
  },
  awaiting_confirmation: {
    label: 'Awaiting confirmation',
    colorClass: 'text-[var(--status-warning)]',
    Icon: ShieldAlert,
  },
  succeeded: { label: 'Succeeded', colorClass: 'text-[var(--status-success)]', Icon: CheckCircle2 },
  failed: { label: 'Failed', colorClass: 'text-[var(--status-danger)]', Icon: XCircle },
  cancelled: { label: 'Cancelled', colorClass: 'text-[var(--text-muted)]', Icon: Ban },
  expired: { label: 'Expired', colorClass: 'text-[var(--text-muted)]', Icon: AlertTriangle },
  untested: { label: 'Untested', colorClass: 'text-[var(--text-muted)]', Icon: Clock },
  available: { label: 'Available', colorClass: 'text-[var(--status-success)]', Icon: CheckCircle2 },
  error: { label: 'Error', colorClass: 'text-[var(--status-danger)]', Icon: XCircle },
  disabled: { label: 'Disabled', colorClass: 'text-[var(--text-muted)]', Icon: Ban },
  active: { label: 'Active', colorClass: 'text-[var(--status-success)]', Icon: CheckCircle2 },
  suspended: { label: 'Suspended', colorClass: 'text-[var(--status-danger)]', Icon: Ban },
  deactivated: { label: 'Deactivated', colorClass: 'text-[var(--text-muted)]', Icon: Ban },
};

export function StatusBadge({ status }: { status: AnyStatus }) {
  const cfg = STATUS_MAP[status] ?? {
    label: String(status),
    colorClass: 'text-[var(--text-secondary)]',
    Icon: Clock,
  };
  const { Icon } = cfg;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.colorClass}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${status === 'running' ? 'animate-spin' : ''}`} />
      <span>{cfg.label}</span>
    </span>
  );
}
