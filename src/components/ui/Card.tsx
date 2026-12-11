import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'warning' | 'error';
  padding?: 'compact' | 'standard' | 'large' | 'none';
}

export function Card({
  variant = 'default',
  padding = 'standard',
  className = '',
  children,
  ...props
}: CardProps) {
  const variants: Record<NonNullable<CardProps['variant']>, string> = {
    default:
      'bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-[var(--shadow-card)]',
    elevated:
      'bg-[var(--bg-elevated)] border border-[var(--border-default)] shadow-[var(--shadow-elevated)]',
    warning:
      'bg-amber-50/60 dark:bg-amber-950/20 border border-amber-300/70 dark:border-amber-700/50',
    error:
      'bg-red-50/60 dark:bg-red-950/20 border border-red-300/70 dark:border-red-700/50',
  };

  const paddings: Record<NonNullable<CardProps['padding']>, string> = {
    none: '',
    compact: 'p-4',
    standard: 'p-5',
    large: 'p-6',
  };

  return (
    <div
      className={`rounded-[12px] transition-colors duration-150 ${variants[variant]} ${paddings[padding]} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
