import { and, between, eq, sql } from 'drizzle-orm';
import type { EngagementInput, EngagementRow } from '@gwj/shared-types';
import { getDb } from '../client';
import { articles } from '../schema/articles';
import { engagementDaily } from '../schema/engagement';
import { utcDay } from './viewRepository';

/**
 * One atomic, indexed INSERT … SELECT. The story must be live when counted.
 * Only its language is copied. The browser cannot set an edition, clock or count.
 */
export async function recordEngagement(
  articleId: string,
  { source, event }: EngagementInput,
  now = new Date(),
): Promise<void> {
  const db = getDb();
  await db
    .insert(engagementDaily)
    .select(
      db
        .select({
          day: sql<string>`${utcDay(now)}::date`.as('day'),
          language: articles.language,
          source: sql<string>`${source}::text`.as('source'),
          event: sql<string>`${event}::text`.as('event'),
          count: sql<number>`1`.as('count'),
        })
        .from(articles)
        .where(and(eq(articles.id, articleId), eq(articles.status, 'published'))),
    )
    .onConflictDoUpdate({
      target: [
        engagementDaily.day,
        engagementDaily.language,
        engagementDaily.source,
        engagementDaily.event,
      ],
      set: { count: sql`${engagementDaily.count} + 1` },
    });
}

/** Up to 72 counters per day across all editions, ordered by UTC calendar date. */
export function engagementRows(days: number, now = new Date()): Promise<EngagementRow[]> {
  const first = new Date(now);
  first.setUTCDate(first.getUTCDate() - days + 1);
  const { day, language, source, event, count } = engagementDaily;
  return getDb()
    .select({ date: day, language, source, event, count })
    .from(engagementDaily)
    .where(between(day, utcDay(first), utcDay(now)))
    .orderBy(day, language, source, event);
}
