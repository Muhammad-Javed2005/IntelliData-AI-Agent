import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, User } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import type { ConsentRecord } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FormField, Input, PasswordInput } from '../../components/ui/FormControls';

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const { pushToast } = useToast();
  const [displayName, setDisplayName] = useState(user?.display_name ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [activeConsent, setActiveConsent] = useState<ConsentRecord | null>(null);
  const [loadingConsent, setLoadingConsent] = useState(true);
  const [updatingConsent, setUpdatingConsent] = useState(false);

  const [passcode, setPasscode] = useState('');
  const [claimingAdmin, setClaimingAdmin] = useState(false);

  const loadConsent = useCallback(async () => {
    if (!user?.email_verified) {
      setLoadingConsent(false);
      return;
    }
    try {
      const res = await apiRequest<{ active_ai_consent: ConsentRecord | null }>('/v1/me/consents');
      setActiveConsent(res.active_ai_consent);
    } catch {
      setActiveConsent(null);
    } finally {
      setLoadingConsent(false);
    }
  }, [user?.email_verified]);

  useEffect(() => {
    void loadConsent();
  }, [loadConsent]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/v1/me', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: displayName.trim() }),
      });
      await refreshUser();
      pushToast({ type: 'success', title: 'Profile updated' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to update profile',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleToggleConsent() {
    setUpdatingConsent(true);
    try {
      if (activeConsent) {
        await apiRequest('/v1/me/consents/ai_data_processing', { method: 'DELETE' });
        pushToast({ type: 'info', title: 'AI processing consent withdrawn' });
      } else {
        await apiRequest('/v1/me/consents', {
          method: 'POST',
          body: JSON.stringify({ scope: 'ai_data_processing' }),
        });
        pushToast({ type: 'success', title: 'AI processing consent granted' });
      }
      await loadConsent();
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Could not update consent',
      });
    } finally {
      setUpdatingConsent(false);
    }
  }

  async function handleClaimAdmin(e: React.FormEvent) {
    e.preventDefault();
    setClaimingAdmin(true);
    try {
      await apiRequest('/v1/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setPasscode('');
      await refreshUser();
      pushToast({ type: 'success', title: 'Administrator role claimed' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Failed to claim admin role',
      });
    } finally {
      setClaimingAdmin(false);
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">Settings</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Manage your profile, external AI privacy consent, and workspace privileges.
        </p>
      </div>

      {/* Profile Card */}
      <Card className="p-6">
        <div className="flex items-center gap-2.5 mb-4">
          <User className="w-4 h-4 text-[var(--accent-primary)]" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Account Profile</h2>
        </div>
        <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
          <FormField label="Email Address">
            <Input value={user?.email ?? ''} disabled />
          </FormField>
          <FormField label="Display Name">
            <Input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
            />
          </FormField>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-[var(--text-muted)]">
              Role: <span className="font-mono font-medium text-[var(--text-primary)]">{user?.role}</span>
            </span>
            <Button type="submit" size="sm" loading={savingProfile}>
              Save Profile
            </Button>
          </div>
        </form>
      </Card>

      {/* AI Privacy Consent Card */}
      <Card className="p-6">
        <div className="flex items-center gap-2.5 mb-2">
          <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)]" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            AI Data Processing Consent
          </h2>
        </div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Controls whether your natural-language prompts, schema metadata, and masked sample rows may be sent to external LLM providers. Database passwords and unmasked secrets are never shared.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)]">
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">
              {loadingConsent
                ? 'Checking status...'
                : activeConsent
                  ? 'Active Consent Granted'
                  : 'Consent Not Active'}
            </div>
            {activeConsent && (
              <div className="text-xs text-[var(--text-muted)] mt-0.5">
                Policy {activeConsent.policy_version} • Granted{' '}
                {new Date(activeConsent.granted_at).toLocaleString()}
              </div>
            )}
          </div>
          <Button
            variant={activeConsent ? 'danger' : 'primary'}
            size="sm"
            loading={updatingConsent}
            disabled={!user?.email_verified || loadingConsent}
            onClick={() => void handleToggleConsent()}
          >
            {activeConsent ? 'Withdraw Consent' : 'Grant Consent'}
          </Button>
        </div>
      </Card>

      {/* Bootstrap Admin Claim (shown to standard users) */}
      {user?.role !== 'admin' && (
        <Card className="p-6">
          <div className="flex items-center gap-2.5 mb-2">
            <KeyRound className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Administrator Bootstrap
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mb-4">
            If this workspace does not yet have an active administrator, enter the server ADMIN_PASSCODE to promote your account.
          </p>
          <form onSubmit={(e) => void handleClaimAdmin(e)} className="flex items-end gap-3">
            <div className="flex-1">
              <FormField label="Bootstrap Passcode">
                <PasswordInput
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter admin passcode"
                />
              </FormField>
            </div>
            <Button type="submit" size="sm" loading={claimingAdmin} disabled={!passcode}>
              Claim Admin Role
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
