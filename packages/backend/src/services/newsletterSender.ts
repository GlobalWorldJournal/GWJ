import {
  NEWSLETTER_BRIEFINGS,
  NEWSLETTER_SEND_HOURS,
  NEWSLETTER_TIME_ZONES,
  SUPPORTED_LANGUAGES,
  type Article,
  type Language,
  type NewsletterBriefing,
} from '@gwj/shared-types';
import { errorFields, logger } from '../logger';
import type { ArticleService } from './articleService';
import type { EmailSender } from './emailSender';
import { newsletterPageUrl, prepareDigest } from './newsletterEmail';
import { newsletterStories } from './newsletterIssue';
import type { NewsletterService } from './newsletterService';

/** How often the sender looks for an issue that is due. */
export const NEWSLETTER_INTERVAL_MS = 60_000;
/** An issue goes out from the send hour for this many hours, then that day is skipped. */
export const NEWSLETTER_WINDOW_HOURS = 5;
/** Fewer fresh stories than this and the day's issue is not worth sending. */
const MIN_STORIES = 3;
const BATCH_SIZE = 50;
const SEND_CONCURRENCY = 10;

export interface NewsletterSenderDeps {
  service: NewsletterService;
  sender: EmailSender;
  articles: Pick<ArticleService, 'list'>;
  /** The API's public origin, for the one-click unsubscribe endpoint. */
  apiBaseUrl: string;
  cdnBaseUrl: string;
  preparePhotos: (articles: readonly Article[]) => Promise<Article[]>;
}

/** The edition-local calendar date (`YYYY-MM-DD`) and hour (0–23) of `now`. */
export function localTime(now: Date, timeZone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

type IssueResult = {
  language: Language;
  briefing: NewsletterBriefing;
  sent: number;
  failed: number;
};

/**
 * Send today's issue of every edition that is due: it is the edition's send hour
 * (in its own time zone), within the window, and there are fresh stories. Returns
 * how many readers each edition mailed. A reader is claimed before the send, so a
 * crash or a refused address loses that reader's issue rather than repeating it.
 */
export async function sendDueIssues(
  deps: NewsletterSenderDeps,
  now: Date = new Date(),
): Promise<IssueResult[]> {
  const results: IssueResult[] = [];
  if (!deps.sender.enabled) return results;
  const { domain } = deps.service.config;
  for (const language of SUPPORTED_LANGUAGES) {
    const { date, hour } = localTime(now, NEWSLETTER_TIME_ZONES[language]);
    const briefing = NEWSLETTER_BRIEFINGS.find((slot) => {
      const start = NEWSLETTER_SEND_HOURS[slot];
      return hour >= start && hour < start + NEWSLETTER_WINDOW_HOURS;
    });
    if (!briefing) continue;
    // A second briefing should only feature reporting published since the
    // morning delivery window closed. Align the cutoff with local noon.
    const since = new Date(now);
    since.setUTCMinutes(0, 0, 0);
    const end = NEWSLETTER_SEND_HOURS.morning + NEWSLETTER_WINDOW_HOURS;
    since.setUTCHours(since.getUTCHours() - (hour - end));
    const stories = await newsletterStories(
      deps.articles,
      language,
      deps.cdnBaseUrl,
      now,
      false,
      briefing === 'evening' ? since : undefined,
    );
    if (stories.length < MIN_STORIES) continue;
    let issue: ReturnType<typeof prepareDigest> | undefined;
    let sent = 0;
    let failed = 0;
    for (;;) {
      const batch = await deps.service.claimRecipients(language, date, BATCH_SIZE, briefing);
      if (batch.length === 0) break;
      // Produce one set of derivatives across all batches, only when someone is due.
      if (!issue) {
        const articles = await deps.preparePhotos(stories).catch((error: unknown) => {
          logger.warn('newsletter photo processing failed', errorFields(error));
          return stories;
        });
        issue = prepareDigest({ language, domain, articles, now, briefing });
      }
      const personalize = issue;
      for (let i = 0; i < batch.length; i += SEND_CONCURRENCY) {
        const outcomes = await Promise.allSettled(
          batch.slice(i, i + SEND_CONCURRENCY).map(async (reader) => {
            const token = encodeURIComponent(deps.service.unsubscribeToken(reader.id));
            await deps.sender.send(
              personalize({
                to: reader.email,
                unsubscribePageUrl: `${newsletterPageUrl(domain, language, 'unsubscribe')}?token=${token}`,
                unsubscribeApiUrl: `${deps.apiBaseUrl}/api/newsletter/unsubscribe?token=${token}`,
              }),
            );
          }),
        );
        for (const outcome of outcomes) {
          if (outcome.status === 'fulfilled') sent += 1;
          else {
            failed += 1;
            logger.error('newsletter send failed', errorFields(outcome.reason));
          }
        }
      }
    }
    if (sent + failed > 0) results.push({ language, briefing, sent, failed });
  }
  return results;
}

/** Run {@link sendDueIssues} every `intervalMs`; a tick never overlaps the previous one. */
export function startNewsletterSender(
  deps: NewsletterSenderDeps,
  intervalMs: number = NEWSLETTER_INTERVAL_MS,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueIssues(deps)
      .then((issues) => {
        for (const issue of issues) logger.info('newsletter issue sent', issue);
      })
      .catch((err: unknown) => logger.error('newsletter tick failed', errorFields(err)))
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  return () => clearInterval(timer);
}
