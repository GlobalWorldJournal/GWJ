import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Language, NewsletterBriefing, NewsletterSubscribeInput } from '@gwj/shared-types';
import { getDb } from '../db/client';
import { newRecordId } from '../db/ids';
import {
  newsletterSubscribers,
  type NewsletterSubscriberRow,
} from '../db/schema/newsletterSubscribers';
import { constraintNameOf } from '../db/pgErrors';
import { BadRequestError, ServiceUnavailableError } from '../errors';
import type { EmailSender } from './emailSender';
import { newsletterPageUrl, renderConfirmationEmail } from './newsletterEmail';
import { signNewsletterToken, verifyNewsletterToken } from './newsletterToken';

/** A reader who asks again within this window is not mailed a second confirmation. */
const CONFIRMATION_COOLDOWN_MS = 10 * 60 * 1000;
const INVALID_LINK = 'This link is not valid.';

export interface NewsletterServiceConfig {
  sender: EmailSender;
  /** Signs the confirmation and unsubscribe links. */
  secret: string;
  /** The reader site's domain, for the links in emails. */
  domain: string;
}

/** The subscriber side of the newsletter: sign-up, confirmation, unsubscribing, batching. */
export interface NewsletterService {
  /** Start (or restart) a subscription; mails a confirmation link unless one just went out. */
  subscribe(input: NewsletterSubscribeInput, now?: Date): Promise<void>;
  confirm(token: string, now?: Date): Promise<{ language: Language }>;
  unsubscribe(token: string, now?: Date): Promise<{ language: Language }>;
  /**
   * Claim up to `limit` confirmed readers of `language` who have not had the issue
   * dated `issueDate` yet, marking them as having had it. Safe across backend
   * tasks (SKIP LOCKED); at most once per reader per day.
   */
  claimRecipients(
    language: Language,
    issueDate: string,
    limit: number,
    briefing?: NewsletterBriefing,
  ): Promise<NewsletterSubscriberRow[]>;
  unsubscribeToken(id: string): string;
  config: NewsletterServiceConfig;
}

function languageOf(row: NewsletterSubscriberRow): Language {
  return row.language as Language;
}

export function createNewsletterService(config: NewsletterServiceConfig): NewsletterService {
  const { sender, secret, domain } = config;

  async function mailConfirmation(row: NewsletterSubscriberRow): Promise<void> {
    if (!sender.enabled) return;
    const language = languageOf(row);
    const token = signNewsletterToken(secret, 'confirm', row.id);
    const url = `${newsletterPageUrl(domain, language, 'confirm')}?token=${encodeURIComponent(token)}`;
    try {
      await sender.send(renderConfirmationEmail(language, url, row.email, row.briefing));
    } catch (error) {
      // An unsuccessful attempt should not lock the address out for ten minutes.
      await getDb()
        .update(newsletterSubscribers)
        .set({ confirmationSentAt: null })
        .where(eq(newsletterSubscribers.id, row.id));
      throw error;
    }
  }

  return {
    config,

    async subscribe(input, now = new Date()) {
      const table = newsletterSubscribers;
      const cutoff = new Date(now.getTime() - CONFIRMATION_COOLDOWN_MS);
      // Each edition and briefing has its own signed links and delivery receipt.
      // Do not overwrite another opt-in or let an old confirmation reactivate it.
      const pending = {
        id: newRecordId(now),
        status: 'pending' as const,
        consentAt: now,
        confirmationSentAt: sender.enabled ? now : null,
        confirmedAt: null,
        unsubscribedAt: null,
      };
      const [row] = await getDb()
        .insert(table)
        .values({
          ...pending,
          email: input.email.toLowerCase(),
          language: input.language,
          briefing: input.briefing ?? 'morning',
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [table.email, table.language, table.briefing],
          set: pending,
          setWhere: or(
            eq(table.status, 'unsubscribed'),
            and(
              eq(table.status, 'pending'),
              or(isNull(table.confirmationSentAt), lte(table.confirmationSentAt, cutoff)),
            ),
          ),
        })
        .returning()
        .catch((error: unknown) => {
          // While older tasks are draining they can only deliver morning issues.
          const constraint = constraintNameOf(error);
          if (
            constraint === 'newsletter_subscribers_rollout' ||
            constraint === 'newsletter_subscribers_email_unique'
          )
            throw new ServiceUnavailableError('Please try again after the newsletter update.');
          throw error;
        });
      if (row) await mailConfirmation(row);
    },

    async confirm(token, now = new Date()) {
      const id = verifyNewsletterToken(secret, 'confirm', token);
      if (!id) throw new BadRequestError(INVALID_LINK);
      const db = getDb();
      const [row] = await db
        .select()
        .from(newsletterSubscribers)
        .where(eq(newsletterSubscribers.id, id));
      // An unsubscribed reader is never re-subscribed by an old confirmation link.
      if (!row || row.status === 'unsubscribed') throw new BadRequestError(INVALID_LINK);
      if (row.status === 'pending') {
        await db
          .update(newsletterSubscribers)
          .set({ status: 'confirmed', confirmedAt: now })
          .where(
            and(eq(newsletterSubscribers.id, id), eq(newsletterSubscribers.status, 'pending')),
          );
      }
      return { language: languageOf(row) };
    },

    async unsubscribe(token, now = new Date()) {
      const id = verifyNewsletterToken(secret, 'unsubscribe', token);
      if (!id) throw new BadRequestError(INVALID_LINK);
      const [row] = await getDb()
        .update(newsletterSubscribers)
        .set({ status: 'unsubscribed', unsubscribedAt: now })
        .where(eq(newsletterSubscribers.id, id))
        .returning();
      if (!row) throw new BadRequestError(INVALID_LINK);
      return { language: languageOf(row) };
    },

    async claimRecipients(language, issueDate, limit, briefing = 'morning') {
      const db = getDb();
      const due = db
        .select({ id: newsletterSubscribers.id })
        .from(newsletterSubscribers)
        .where(
          and(
            eq(newsletterSubscribers.status, 'confirmed'),
            eq(newsletterSubscribers.language, language),
            eq(newsletterSubscribers.briefing, briefing),
            sql`(${newsletterSubscribers.lastIssueOn} is null or ${newsletterSubscribers.lastIssueOn} < ${issueDate})`,
          ),
        )
        .orderBy(newsletterSubscribers.id)
        .limit(limit)
        .for('update', { skipLocked: true });
      return db
        .update(newsletterSubscribers)
        .set({ lastIssueOn: issueDate })
        .where(inArray(newsletterSubscribers.id, due))
        .returning();
    },

    unsubscribeToken(id) {
      return signNewsletterToken(secret, 'unsubscribe', id);
    },
  };
}
