import { sql } from 'drizzle-orm';
import { bigint, check, date, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import {
  ENGAGEMENT_EVENTS,
  ENGAGEMENT_SOURCES,
  SUPPORTED_LANGUAGES,
  type EngagementEvent,
  type EngagementSource,
  type Language,
} from '@gwj/shared-types';
import { sqlInList } from '../sqlLiterals';

/**
 * One counter per UTC day, edition, traffic source and event. No visitor,
 * session, article identifier, URL, IP address or individual event timestamps.
 * The primary key also serves the bounded date-range report.
 */
export const engagementDaily = pgTable(
  'engagement_daily',
  {
    day: date({ mode: 'string' }).notNull(),
    language: text().$type<Language>().notNull(),
    source: text().$type<EngagementSource>().notNull(),
    event: text().$type<EngagementEvent>().notNull(),
    count: bigint({ mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.language, t.source, t.event] }),
    check(
      'engagement_daily_language_check',
      sql`${t.language} IN ${sqlInList(SUPPORTED_LANGUAGES)}`,
    ),
    check('engagement_daily_source_check', sql`${t.source} IN ${sqlInList(ENGAGEMENT_SOURCES)}`),
    check('engagement_daily_event_check', sql`${t.event} IN ${sqlInList(ENGAGEMENT_EVENTS)}`),
    check('engagement_daily_count_check', sql`${t.count} > 0`),
  ],
);
