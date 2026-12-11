import React, { useState } from 'react';
import { ShieldCheck, Lock } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import type { ConsentRecord } from '../../types/api';
import { Button } from './Button';
import { Card } from './Card';

interface ConsentCardProps {
  onGranted: (consent: ConsentRecord) => void;
  onCancel?: () => void;
  onOpenSettings?: () => void;
}

export function ConsentCard({ onGranted, onCancel, onOpenSettings }: ConsentCardProps) {
  const { pushToast } = useToast();
  const [submitting, setSubmitting] = useState(false);

  async function handleAgree() {
    setSubmitting(true);
    try {
      const res = await apiRequest<{ consent: ConsentRecord }>('/v1/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          scope: 'ai_data_processing',
          policy_version: '2026-01',
          provider_scope: 'external_llm_providers',
        }),
      });
      pushToast({ type: 'success', title: 'AI data processing consent recorded' });
      onGranted(res.consent);
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not save consent',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="p-6 max-w-xl mx-auto">
      <div className="flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            Consent to External AI Data Processing
          </h3>
          <p className="text-sm text-[var(--text-secondary)] mt-1 leading-relaxed">
            Before IntelliData-AI sends metadata to the configured model provider to plan SQL queries or ETL
            transforms, please review and approve what context is shared.
          </p>

          <div className="mt-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] p-4 space-y-2 text-xs text-[var(--text-secondary)]">
            <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              What is shared with the model
            </div>
            <ul className="list-disc pl-5 space-y-1">
              <li>Your natural-language prompt and recent chat turns</li>
              <li>Database schema metadata (table names, column names, types)</li>
              <li>Masked dataset sample values (sensitive columns and PII patterns are redacted)</li>
            </ul>
            <p className="pt-1 text-[var(--text-muted)]">
              Database passwords, connection secrets, and unmasked credentials are never sent to AI providers.
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            {onOpenSettings ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-2"
              >
                Manage in Settings anytime
              </button>
            ) : (
              <span className="text-xs text-[var(--text-muted)]">Policy v2026-01</span>
            )}
            <div className="flex items-center gap-2.5">
              {onCancel && (
                <Button variant="secondary" size="sm" onClick={onCancel} disabled={submitting}>
                  Cancel
                </Button>
              )}
              <Button size="sm" loading={submitting} onClick={handleAgree}>
                Agree & Continue
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
