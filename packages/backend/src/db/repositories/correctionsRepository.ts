import { sql } from 'drizzle-orm';
import { CorrectionsFeedSchema, type Language } from '@gwj/shared-types';
import { getDb } from '../client';
import { articles } from '../schema/articles';

const FEED_SIZE = 30;

// Sort by the notice itself. Later photo edits do not move a correction.
export async function correctionsFeed(language: Language) {
  const rows = await getDb().execute(sql`
    SELECT ${articles.slug}, ${articles.title}, note ->> 'text' AS text, note ->> 'at' AS at
    FROM ${articles}
    CROSS JOIN LATERAL jsonb_array_elements(${articles.corrections}) WITH ORDINALITY AS notices(note, position)
    WHERE ${articles.status} = 'published' AND ${articles.language} = ${language}
    ORDER BY (note ->> 'at')::timestamptz DESC, ${articles.id} DESC, position DESC
    LIMIT ${FEED_SIZE}
  `);
  return CorrectionsFeedSchema.parse({ data: Array.from(rows) });
}
