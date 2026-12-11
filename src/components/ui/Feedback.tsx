import React from 'react';

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-[12px] border border-dashed border-[var(--border-default)] bg-[var(--bg-surface)]">
      <div className="w-11 h-11 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-center text-[var(--text-secondary)] mb-4">
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="text-sm text-[var(--text-secondary)] mt-1.5 max-w-md">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-md bg-[var(--bg-secondary)] ${className}`}
      aria-hidden="true"
    />
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="w-full space-y-1">
      {label && (
        <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
          <span>{label}</span>
          <span className="font-mono tabular-nums">{pct}%</span>
        </div>
      )}
      <div className="h-2 w-full rounded-full bg-[var(--bg-secondary)] overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-[#4F46E5] to-[#8B5CF6] transition-all duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
