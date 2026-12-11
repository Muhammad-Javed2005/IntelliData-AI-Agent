import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from '../core/config.js';
import { logger } from '../core/logger.js';

export interface OutboxEmail {
  id: string;
  recipient_email: string;
  subject: string;
  body_text: string;
  action_url: string;
  purpose: string;
  created_at: string;
}

export class EmailAdapter {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  sendTransactionalEmail(params: {
    to: string;
    subject: string;
    bodyText: string;
    actionUrl: string;
    purpose: 'verify_email' | 'reset_password';
  }): void {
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
