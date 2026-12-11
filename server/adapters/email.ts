import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from '../core/config.ts';
import { logger } from '../core/logger.ts';

export interface OutboxEmail {
  id: string;
  recipient_email: string;
  subject: string;
  body_text: string;
  action_url: string;
  purpose: string;
  created_at: string;
}

const DEFAULT_RESEND_FROM = 'IntelliData-AI <onboarding@resend.dev>';
const UNVERIFIABLE_CONSUMER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractEmailAddress(fromHeader: string): string {
  const angleMatch = fromHeader.match(/<([^>]+)>/);
  return (angleMatch ? angleMatch[1] : fromHeader).trim().toLowerCase();
}

function resolveResendFromAddress(raw?: string): string {
  if (!raw) return DEFAULT_RESEND_FROM;
  const trimmed = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!trimmed) return DEFAULT_RESEND_FROM;

  const email = extractEmailAddress(trimmed);
  const domain = email.split('@')[1] ?? '';
  if (!domain || UNVERIFIABLE_CONSUMER_DOMAINS.has(domain)) {
    const displayNameMatch = trimmed.match(/^([^<]+)<[^>]+>$/);
    const displayName = displayNameMatch ? displayNameMatch[1].trim() : '';
    return displayName ? `${displayName} <onboarding@resend.dev>` : DEFAULT_RESEND_FROM;
  }
  return trimmed;
}

function buildHtmlEmail(params: {
  subject: string;
  actionUrl: string;
  purpose: 'verify_email' | 'reset_password';
}): string {
  const isVerify = params.purpose === 'verify_email';
  const heading = isVerify ? 'Verify your email address' : 'Reset your password';
  const intro = isVerify
    ? 'Click the button below to verify your email address for IntelliData-AI. This link expires in 24 hours.'
    : 'Click the button below to choose a new password for your IntelliData-AI account. This link expires in 1 hour.';
  const cta = isVerify ? 'Verify Email Address' : 'Reset Password';
  const safeUrl = escapeHtml(params.actionUrl);

  return `<!doctype html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; color:#0f172a; padding:32px 16px; margin:0;">
    <div style="max-width:520px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; padding:28px;">
      <div style="font-size:16px; font-weight:700; color:#4f46e5; margin-bottom:12px;">IntelliData-AI</div>
      <h1 style="font-size:20px; margin:0 0 12px 0; color:#0f172a;">${escapeHtml(heading)}</h1>
      <p style="font-size:14px; line-height:1.6; color:#475569; margin:0 0 20px 0;">${escapeHtml(intro)}</p>
      <a href="${safeUrl}" style="display:inline-block; background:#4f46e5; color:#ffffff; text-decoration:none; font-weight:600; font-size:14px; padding:12px 20px; border-radius:8px;">${escapeHtml(cta)}</a>
      <p style="font-size:12px; line-height:1.5; color:#64748b; margin:20px 0 0 0; word-break:break-all;">
        Or copy and paste this link into your browser:<br />
        <a href="${safeUrl}" style="color:#4f46e5;">${safeUrl}</a>
      </p>
    </div>
  </body>
</html>`;
}

export type EmailFetchFn = typeof fetch;

export class EmailAdapter {
  private readonly db: DatabaseSync;
  private readonly fetchFn?: EmailFetchFn;

  constructor(db: DatabaseSync, fetchFn?: EmailFetchFn) {
    this.db = db;
    this.fetchFn = fetchFn;
  }

  private async postResendEmail(params: {
    apiKey: string;
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ ok: boolean; status: number; errorMessage?: string; id?: string }> {
    const fetchImpl = this.fetchFn ?? fetch;
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: params.from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });

    const rawText = await response.text().catch(() => '');
    let parsed: { id?: string; message?: string; name?: string } = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as { id?: string; message?: string; name?: string }) : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        errorMessage: parsed.message || rawText || `HTTP ${response.status}`,
      };
    }

    return { ok: true, status: response.status, id: parsed.id };
  }

  async sendTransactionalEmail(params: {
    to: string;
    subject: string;
    bodyText: string;
    actionUrl: string;
    purpose: 'verify_email' | 'reset_password';
  }): Promise<void> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const settings = getSettings();

    // Store in dev mail-catcher outbox when not in production (P2.2)
    if (settings.nodeEnv !== 'production') {
      this.db
        .prepare(
          `INSERT INTO dev_mail_outbox (id, recipient_email, subject, body_text, action_url, purpose, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, params.to, params.subject, params.bodyText, params.actionUrl, params.purpose, now);
    }

    // Send real email via Resend when configured (skip live network calls during Vitest unless fetchFn injected)
    const shouldSendLive = Boolean(settings.resendApiKey) && (!process.env.VITEST || Boolean(this.fetchFn));
    if (shouldSendLive && settings.resendApiKey) {
      const resolvedFrom = resolveResendFromAddress(settings.emailFrom);
      const html = buildHtmlEmail({
        subject: params.subject,
        actionUrl: params.actionUrl,
        purpose: params.purpose,
      });

      try {
        let result = await this.postResendEmail({
          apiKey: settings.resendApiKey,
          from: resolvedFrom,
          to: params.to,
          subject: params.subject,
          text: params.bodyText,
          html,
        });

        // If configured custom domain is unverified in Resend, retry with onboarding@resend.dev
        if (
          !result.ok &&
          (result.status === 403 || result.status === 422) &&
          !resolvedFrom.toLowerCase().includes('onboarding@resend.dev')
        ) {
          logger.info('resend_sender_fallback_to_onboarding', {
            purpose: params.purpose,
            status: result.status,
          });
          result = await this.postResendEmail({
            apiKey: settings.resendApiKey,
            from: DEFAULT_RESEND_FROM,
            to: params.to,
            subject: params.subject,
            text: params.bodyText,
            html,
          });
        }

        if (!result.ok) {
          logger.error('resend_email_delivery_failed', {
            purpose: params.purpose,
            status: result.status,
            error: result.errorMessage,
          });
        } else {
          logger.info('resend_email_delivered', {
            purpose: params.purpose,
            providerId: result.id ?? id,
          });
        }
      } catch (err) {
        logger.error('resend_email_request_error', {
          purpose: params.purpose,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Never log actionUrl containing single-use token
    logger.info('transactional_email_dispatched', {
      purpose: params.purpose,
      outboxId: id,
    });
  }

  listDevOutbox(recipientEmail?: string): OutboxEmail[] {
    if (recipientEmail) {
      return this.db
        .prepare(
          'SELECT * FROM dev_mail_outbox WHERE recipient_email = ? ORDER BY created_at DESC LIMIT 20'
        )
        .all(recipientEmail.trim().toLowerCase()) as unknown as OutboxEmail[];
    }
    return this.db
      .prepare('SELECT * FROM dev_mail_outbox ORDER BY created_at DESC LIMIT 20')
      .all() as unknown as OutboxEmail[];
  }
}
