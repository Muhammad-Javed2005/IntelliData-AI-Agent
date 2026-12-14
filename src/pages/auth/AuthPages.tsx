import React, { useEffect, useState } from 'react';
import { Database, Mail, ShieldCheck, ArrowLeft, CheckCircle2, AlertTriangle, Sun, Moon } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { apiRequest, ApiClientError } from '../../lib/api';
import { signInWithGoogle } from '../../lib/firebase';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FormField, Input, PasswordInput } from '../../components/ui/FormControls';
import { Dialog } from '../../components/ui/Dialog';

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

interface DevMailItem {
  id: string;
  recipient_email: string;
  subject: string;
  body_text: string;
  action_url: string;
  purpose: string;
  created_at: string;
}

function AuthShell({
  title,
  subtitle,
  children,
  onNavigate,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  onNavigate: (path: string) => void;
}) {
  const { resolvedTheme, toggleTheme } = useTheme();
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [outboxItems, setOutboxItems] = useState<DevMailItem[]>([]);

  const loadOutbox = async () => {
    try {
      const data = await apiRequest<{ items: DevMailItem[] }>('/v1/auth/dev-mail', { skipAuthRefresh: true });
      setOutboxItems(data.items);
    } catch {
      setOutboxItems([]);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center px-4 py-10 bg-[var(--bg-app)] relative overflow-hidden">
      {/* Subtle approved background decorative radial */}
      <div
        className="pointer-events-none fixed inset-0 opacity-40 dark:opacity-25"
        style={{
          background:
            'radial-gradient(circle at 20% 20%, rgba(79, 70, 229, 0.14), transparent 45%), radial-gradient(circle at 80% 80%, rgba(14, 165, 233, 0.12), transparent 45%)',
        }}
      />

      <div className="fixed top-4 right-4 z-10 flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setOutboxOpen(true);
            void loadOutbox();
          }}
        >
          <Mail className="w-3.5 h-3.5" />
          <span>Dev Inbox</span>
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          aria-label="Toggle color theme"
        >
          {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </Button>
      </div>

      <div className="w-full max-w-[440px] relative z-10">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#8B5CF6] flex items-center justify-center text-white shadow-sm mb-3">
            <Database className="w-5 h-5" />
          </div>
          <span className="text-lg font-bold font-display tracking-tight text-[var(--text-primary)]">
            IntelliData-AI
          </span>
        </div>

        <Card padding="large" variant="elevated">
          <div className="mb-5">
            <h1 className="text-xl font-bold text-[var(--text-primary)]">{title}</h1>
            <p className="text-sm text-[var(--text-secondary)] mt-1">{subtitle}</p>
          </div>
          {children}
        </Card>
      </div>

      <Dialog
        open={outboxOpen}
        onClose={() => setOutboxOpen(false)}
        title="Local Development Mail Catcher"
        description="Inspect verification and password reset links sent in local preview."
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3">
          {outboxItems.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">
              No emails dispatched yet. Register or request a password reset to view links here.
            </p>
          ) : (
            outboxItems.map((m) => (
              <div
                key={m.id}
                className="p-3.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-primary)]">{m.recipient_email}</span>
                  <span className="font-mono">{new Date(m.created_at).toLocaleTimeString()}</span>
                </div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">{m.subject}</p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs font-mono text-[var(--text-secondary)] truncate">
                    {m.action_url}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      setOutboxOpen(false);
                      try {
                        const u = new URL(m.action_url);
                        onNavigate(`${u.pathname}${u.search}`);
                      } catch {
                        onNavigate('/verify-email');
                      }
                    }}
                  >
                    Open link
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </Dialog>
    </div>
  );
}

export function LoginPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { login, loginWithFirebaseToken } = useAuth();
  const { pushToast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    needs_bootstrap: boolean;
    passcode_required: boolean;
  } | null>(null);
  const [showAdminClaim, setShowAdminClaim] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminDisplayName, setAdminDisplayName] = useState('Platform Admin');

  useEffect(() => {
    apiRequest<{ needs_bootstrap: boolean; passcode_required: boolean }>(
      '/v1/auth/admin-bootstrap-status',
      { skipAuthRefresh: true }
    )
      .then(setBootstrapStatus)
      .catch(() => setBootstrapStatus(null));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      onNavigate('/');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiRequest('/v1/auth/admin-bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          display_name: adminDisplayName,
          passcode: adminPasscode || undefined,
        }),
        skipAuthRefresh: true,
      });
      pushToast({
        type: 'success',
        title: 'Administrator account claimed',
        message: 'Signing you in now.',
      });
      await login(email, password);
      onNavigate('/');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to claim admin account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleSubmitting(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      await loginWithFirebaseToken(idToken);
      onNavigate('/');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Google sign-in failed.'
      );
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={showAdminClaim ? 'Claim initial admin account' : 'Sign in to IntelliData-AI'}
      subtitle={
        showAdminClaim
          ? 'Set up the first platform administrator account.'
          : 'Access your data connections, datasets, and AI workflows.'
      }
      onNavigate={onNavigate}
    >
      {bootstrapStatus?.needs_bootstrap && !showAdminClaim && (
        <div className="mb-4 p-3 rounded-lg border border-indigo-300/70 dark:border-indigo-700/60 bg-indigo-50/70 dark:bg-indigo-950/30 flex items-center justify-between gap-3">
          <div className="text-xs text-[var(--text-primary)]">
            <p className="font-semibold">First-run setup available</p>
            <p className="text-[var(--text-secondary)]">No administrator has been configured yet.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowAdminClaim(true)}>
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Claim Admin</span>
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg border border-red-300/70 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-[var(--status-danger)]"
        >
          {error}
        </div>
      )}

      <form onSubmit={showAdminClaim ? handleBootstrapAdmin : handleSubmit} className="space-y-4">
        {showAdminClaim && (
          <FormField label="Admin display name" htmlFor="admin-name" required>
            <Input
              id="admin-name"
              value={adminDisplayName}
              onChange={(e) => setAdminDisplayName(e.target.value)}
              required
            />
          </FormField>
        )}

        <FormField label="Email address" htmlFor="login-email" required>
          <Input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="analyst@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </FormField>

        <FormField
          label="Password"
          htmlFor="login-password"
          hint={showAdminClaim ? 'Minimum 12 characters with letters and numbers or symbols.' : undefined}
          required
        >
          <PasswordInput
            id="login-password"
            autoComplete={showAdminClaim ? 'new-password' : 'current-password'}
            placeholder="••••••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </FormField>

        {showAdminClaim && bootstrapStatus?.passcode_required && (
          <FormField label="Server admin passcode" htmlFor="admin-passcode" required>
            <PasswordInput
              id="admin-passcode"
              value={adminPasscode}
              onChange={(e) => setAdminPasscode(e.target.value)}
              required
            />
          </FormField>
        )}

        {!showAdminClaim && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onNavigate('/forgot-password')}
              className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
            >
              Forgot password?
            </button>
          </div>
        )}

        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {showAdminClaim ? 'Claim administrator & sign in' : 'Sign in'}
        </Button>

        {!showAdminClaim && (
          <>
            <div className="relative my-2 flex items-center">
              <div className="flex-grow border-t border-[var(--border-default)]" />
              <span className="mx-3 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                or
              </span>
              <div className="flex-grow border-t border-[var(--border-default)]" />
            </div>

            <Button
              type="button"
              variant="outline"
              size="lg"
              loading={googleSubmitting}
              onClick={handleGoogleSignIn}
              className="w-full"
            >
              <GoogleGlyph />
              <span>Continue with Google</span>
            </Button>
          </>
        )}

        <div className="pt-2 text-center text-xs text-[var(--text-secondary)]">
          {showAdminClaim ? (
            <button
              type="button"
              onClick={() => setShowAdminClaim(false)}
              className="font-medium text-[var(--accent-primary)] hover:underline"
            >
              Back to regular sign in
            </button>
          ) : (
            <>
              Don&apos;t have an account?{' '}
              <button
                type="button"
                onClick={() => onNavigate('/register')}
                className="font-semibold text-[var(--accent-primary)] hover:underline"
              >
                Create account
              </button>
            </>
          )}
        </div>
      </form>
    </AuthShell>
  );
}

export function RegisterPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { loginWithFirebaseToken } = useAuth();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [deliveryInfo, setDeliveryInfo] = useState<{
    delivered: boolean;
    mode: string;
    detail?: string;
  } | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleSubmitting(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      await loginWithFirebaseToken(idToken);
      onNavigate('/');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Google sign-in failed.'
      );
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        email_delivery?: { delivered: boolean; mode: string; detail?: string };
      }>('/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, display_name: displayName || undefined }),
        skipAuthRefresh: true,
      });
      setDeliveryInfo(res.email_delivery ?? null);
      setRegisteredEmail(email);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to register.');
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredEmail) {
    const failedDelivery = deliveryInfo && !deliveryInfo.delivered;
    return (
      <AuthShell
        title={failedDelivery ? 'Account created — email not delivered' : 'Check your email'}
        subtitle="Verification is required before accessing data connections or AI workflows."
        onNavigate={onNavigate}
      >
        <div className="space-y-4">
          {failedDelivery ? (
            <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300/70 dark:border-amber-700/60 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
              <div className="text-sm text-[var(--text-primary)] space-y-1">
                <p className="font-medium">
                  Your account was created for <span className="font-semibold">{registeredEmail}</span>, but the verification email could not be sent.
                </p>
                {deliveryInfo?.detail && (
                  <p className="text-xs text-[var(--text-secondary)]">{deliveryInfo.detail}</p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-start gap-3">
              <Mail className="w-5 h-5 text-[var(--accent-primary)] shrink-0 mt-0.5" />
              <div className="text-sm text-[var(--text-secondary)]">
                We sent a verification link to{' '}
                <span className="font-semibold text-[var(--text-primary)]">{registeredEmail}</span>.
                {deliveryInfo?.mode === 'dev_outbox' && (
                  <>
                    {' '}
                    In local preview, open <span className="font-semibold">Dev Inbox</span> in the top-right corner to inspect the link.
                  </>
                )}
              </div>
            </div>
          )}
          <Button size="lg" className="w-full" onClick={() => onNavigate('/login')}>
            Continue to sign in
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Register with your email to get started with IntelliData-AI."
      onNavigate={onNavigate}
    >
      {error && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg border border-red-300/70 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-[var(--status-danger)]"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Full name" htmlFor="reg-name">
          <Input
            id="reg-name"
            placeholder="Alex Rivera"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </FormField>

        <FormField label="Email address" htmlFor="reg-email" required>
          <Input
            id="reg-email"
            type="email"
            autoComplete="email"
            placeholder="analyst@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </FormField>

        <FormField
          label="Password"
          htmlFor="reg-password"
          hint="At least 12 characters with letters and at least one number or symbol."
          required
        >
          <PasswordInput
            id="reg-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </FormField>

        <FormField label="Confirm password" htmlFor="reg-confirm" required>
          <PasswordInput
            id="reg-confirm"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </FormField>

        <Button type="submit" size="lg" loading={submitting} className="w-full">
          Create account
        </Button>

        <div className="relative my-2 flex items-center">
          <div className="flex-grow border-t border-[var(--border-default)]" />
          <span className="mx-3 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
            or
          </span>
          <div className="flex-grow border-t border-[var(--border-default)]" />
        </div>

        <Button
          type="button"
          variant="outline"
          size="lg"
          loading={googleSubmitting}
          onClick={handleGoogleSignIn}
          className="w-full"
        >
          <GoogleGlyph />
          <span>Continue with Google</span>
        </Button>

        <div className="pt-2 text-center text-xs text-[var(--text-secondary)]">
          Already have an account?{' '}
          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="font-semibold text-[var(--accent-primary)] hover:underline"
          >
            Sign in
          </button>
        </div>
      </form>
    </AuthShell>
  );
}

export function VerifyEmailPage({
  token,
  onNavigate,
}: {
  token: string | null;
  onNavigate: (path: string) => void;
}) {
  const { refreshUser } = useAuth();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>(
    token ? 'verifying' : 'error'
  );
  const [message, setMessage] = useState(
    token ? 'Verifying your email address...' : 'Missing verification token.'
  );
  const [resendEmail, setResendEmail] = useState('');
  const [resendSent, setResendSent] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    apiRequest<{ message: string }>('/v1/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
      skipAuthRefresh: true,
    })
      .then((res) => {
        if (!active) return;
        setStatus('success');
        setMessage(res.message);
        void refreshUser();
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setMessage(
          err instanceof ApiClientError ? err.message : 'Verification link is invalid or expired.'
        );
      });
    return () => {
      active = false;
    };
  }, [token, refreshUser]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResendError(null);
    setResendSent(false);
    setResendLoading(true);
    try {
      await apiRequest('/v1/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: resendEmail }),
        skipAuthRefresh: true,
      });
      setResendSent(true);
    } catch (err) {
      setResendError(err instanceof ApiClientError ? err.message : 'Unable to send verification link.');
    } finally {
      setResendLoading(false);
    }
  };

  return (
    <AuthShell
      title="Email verification"
      subtitle="Confirming your account email address."
      onNavigate={onNavigate}
    >
      <div className="space-y-4">
        {status === 'verifying' && (
          <p className="text-sm text-[var(--text-secondary)]">{message}</p>
        )}
        {status === 'success' && (
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-300/70 dark:border-emerald-700/60 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[var(--status-success)] shrink-0 mt-0.5" />
            <p className="text-sm text-[var(--text-primary)]">{message}</p>
          </div>
        )}
        {status === 'error' && (
          <>
            <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300/70 dark:border-amber-700/60 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
              <p className="text-sm text-[var(--text-primary)]">{message}</p>
            </div>
            <form onSubmit={handleResend} className="space-y-3">
              <FormField label="Resend verification link" htmlFor="resend-email">
                <Input
                  id="resend-email"
                  type="email"
                  placeholder="analyst@company.com"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  required
                />
              </FormField>
              <Button type="submit" variant="outline" loading={resendLoading} className="w-full">
                Send new verification link
              </Button>
              {resendError && (
                <p className="text-xs text-[var(--status-danger)]">{resendError}</p>
              )}
              {resendSent && (
                <p className="text-xs text-[var(--text-secondary)]">
                  If an eligible unverified account exists, a new link was sent.
                </p>
              )}
            </form>
          </>
        )}
        <Button size="lg" className="w-full" onClick={() => onNavigate('/login')}>
          Continue to sign in
        </Button>
      </div>
    </AuthShell>
  );
}

export function ForgotPasswordPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/v1/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email }),
        skipAuthRefresh: true,
      });
      setSubmitted(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email address and we will send a time-limited reset link."
      onNavigate={onNavigate}
    >
      {submitted ? (
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            If an eligible account exists for <span className="font-semibold text-[var(--text-primary)]">{email}</span>, a password reset link has been sent.
          </p>
          <Button size="lg" className="w-full" onClick={() => onNavigate('/login')}>
            Return to sign in
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Email address" htmlFor="forgot-email" required>
            <Input
              id="forgot-email"
              type="email"
              placeholder="analyst@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </FormField>
          <Button type="submit" size="lg" loading={submitting} className="w-full">
            Send reset link
          </Button>
          <button
            type="button"
            onClick={() => onNavigate('/login')}
            className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] pt-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to sign in</span>
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage({
  token,
  onNavigate,
}: {
  token: string | null;
  onNavigate: (path: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError('Missing password reset token.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/v1/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify({ token, new_password: password }),
        skipAuthRefresh: true,
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Set a new password"
      subtitle="Completing a password reset signs out all active sessions."
      onNavigate={onNavigate}
    >
      {done ? (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-300/70 dark:border-emerald-700/60 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[var(--status-success)] shrink-0 mt-0.5" />
            <p className="text-sm text-[var(--text-primary)]">
              Your password has been updated and all other sessions have been signed out.
            </p>
          </div>
          <Button size="lg" className="w-full" onClick={() => onNavigate('/login')}>
            Sign in with new password
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-red-300/70 dark:border-red-700/60 bg-red-50/70 dark:bg-red-950/30 text-xs text-[var(--status-danger)]"
            >
              {error}
            </div>
          )}
          <FormField
            label="New password"
            htmlFor="reset-pw"
            hint="Minimum 12 characters with letters and numbers or symbols."
            required
          >
            <PasswordInput
              id="reset-pw"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </FormField>
          <FormField label="Confirm new password" htmlFor="reset-confirm" required>
            <PasswordInput
              id="reset-confirm"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </FormField>
          <Button type="submit" size="lg" loading={submitting} className="w-full">
            Reset password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
