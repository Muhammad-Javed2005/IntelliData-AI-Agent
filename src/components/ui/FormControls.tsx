import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface FormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
}: FormFieldProps) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={htmlFor}
        className="block text-[13px] font-medium text-[var(--text-primary)] leading-[18px]"
      >
        {label}
        {required && (
          <span className="text-[var(--status-danger)] ml-1" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-[var(--status-danger)]" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-[var(--text-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { hasError?: boolean }
>(({ className = '', hasError, ...props }, ref) => (
  <input
    ref={ref}
    className={`w-full h-[42px] px-3.5 text-sm rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40 ${
      hasError
        ? 'border-[var(--status-danger)]'
        : 'border-[var(--border-default)] focus:border-[var(--accent-primary)]'
    } disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    {...props}
  />
));
Input.displayName = 'Input';

export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { hasError?: boolean }
>(({ className = '', hasError, ...props }, ref) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        ref={ref}
        type={visible ? 'text' : 'password'}
        hasError={hasError}
        className={`pr-10 ${className}`}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
});
PasswordInput.displayName = 'PasswordInput';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { hasError?: boolean }
>(({ className = '', hasError, ...props }, ref) => (
  <textarea
    ref={ref}
    className={`w-full min-h-[100px] p-3.5 text-sm rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40 ${
      hasError
        ? 'border-[var(--status-danger)]'
        : 'border-[var(--border-default)] focus:border-[var(--accent-primary)]'
    } disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { hasError?: boolean }
>(({ className = '', hasError, children, ...props }, ref) => (
  <select
    ref={ref}
    className={`w-full h-[42px] px-3 text-sm rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] border transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40 ${
      hasError
        ? 'border-[var(--status-danger)]'
        : 'border-[var(--border-default)] focus:border-[var(--accent-primary)]'
    } disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';
