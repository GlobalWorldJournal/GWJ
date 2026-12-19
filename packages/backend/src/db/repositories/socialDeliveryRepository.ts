import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  localePrefix,
  SLUG_PATTERN,
  SOCIAL_DELIVERY_LIMIT,
  SocialDeliveriesSchema,
  type SocialDelivery,
  type SocialDeliveries,
} from '@gwj/shared-types';
import { getDb } from '../client';
import { articleChannelPosts as posts } from '../schema/articleChannelPosts';
import { articles } from '../schema/articles';
import { channelJobs as jobs, type ChannelJobRow } from '../schema/channelJobs';

const destinations = new Map<string, Pick<SocialDelivery, 'channel' | 'language'>>();
for (const channel of ['instagram', 'instagram-story', 'threads'] as const) {
  for (const language of ['en', 'es'] as const) {
    destinations.set(`${channel}:${language}`, { channel, language });
  }
}

type Evidence = Pick<ChannelJobRow, 'action' | 'status'> & {
  hasError: boolean;
  hasRecord: boolean;
  confirmed: boolean;
  submitted: boolean;
  processing: boolean;
};

function deliveryState(row: Evidence): SocialDelivery['status'] {
  if (row.status === 'failed') return 'review';
  if (row.action === 'retract') {
    if (row.status === 'done') return row.hasRecord ? 'review' : 'withdrawn';
  } else {
    if (row.confirmed) return 'confirmed';
    // An acknowledged request without a receipt is ambiguous, never a confirmed post.
    if (row.submitted && !row.processing) return 'review';
    if (row.status === 'done') return row.hasRecord ? 'review' : 'skipped';
  }
  return row.hasError && !row.processing ? 'retrying' : 'pending';
}

const postEdition = sql`split_part(${posts.channel}, ':', 2)`;
const confirmedPost = sql<boolean>`coalesce(
  (${posts.ref} -> '_pendingDeliveryId') is null
  and jsonb_typeof(${posts.ref} -> 'mediaId') = 'string'
  and (${posts.ref} ->> 'mediaId') ~ '^[1-9][0-9]*$'
  and ((${posts.ref} -> 'language') is null or ${posts.ref} ->> 'language' = ${postEdition})
  and coalesce(${posts.ref} -> 'story', 'false'::jsonb) =
    to_jsonb(split_part(${posts.channel}, ':', 1) = 'instagram-story')
  , false)`;

/** A correction can affect a much older post, outside the latest jobs. Use the
 * first checkpoint as a conservative lower bound, including corrections made
 * during publication. Read the latest public note, never expose receipt IDs. */
async function correctedPosts() {
  const at = sql<string>`${articles.corrections} -> -1 ->> 'at'`;
  const rows = await getDb()
    .select({
      channel: posts.channel,
      title: articles.title,
      slug: articles.slug,
      at,
      text: sql<string>`${articles.corrections} -> -1 ->> 'text'`,
    })
    .from(articles)
    .innerJoin(posts, eq(articles.id, posts.articleId))
    .where(
      and(
        eq(articles.status, 'published'),
        eq(articles.language, postEdition),
        inArray(posts.channel, [...destinations.keys()]),
        confirmedPost,
        // Notes are appended in ISO UTC milliseconds by the article service.
        sql`${at} >= to_char(${posts.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      ),
    )
    .orderBy(desc(at), desc(posts.id))
    .limit(SOCIAL_DELIVERY_LIMIT);
  return rows.flatMap((row) => {
    const target = destinations.get(row.channel);
    if (!target || !SLUG_PATTERN.test(row.slug)) return [];
    return [
      {
        ...target,
        title: row.title,
        path: `${localePrefix(target.language)}/article/${row.slug}`,
        correction: { at: row.at, text: row.text },
      },
    ];
  });
}

/** Read-only. Narrow the descending job scan before the indexed joins. A single
 * current delivery reference can only describe the newest job for that pair.
 * The query returns boolean evidence, never raw errors or Graph identifiers. */
export async function recentSocialDeliveries(
  includeCorrections = false,
): Promise<SocialDeliveries> {
  const db = getDb();
  const recent = db
    .select({
      id: jobs.id,
      articleId: jobs.articleId,
      channel: jobs.channel,
      action: jobs.action,
      status: jobs.status,
      hasError: sql<boolean>`${jobs.lastError} is not null`.as('has_error'),
      lockedUntil: jobs.lockedUntil,
      createdAt: jobs.createdAt,
      updatedAt: jobs.updatedAt,
      nextAttemptAt: jobs.nextAttemptAt,
    })
    .from(jobs)
    .where(
      and(
        inArray(jobs.channel, [...destinations.keys()]),
        inArray(jobs.action, ['publish', 'retract']),
      ),
    )
    .orderBy(desc(jobs.id))
    .limit(SOCIAL_DELIVERY_LIMIT * 4)
    .as('recent');
  const edition = sql`split_part(${recent.channel}, ':', 2)`;
  const rows = await db
    .select({
      articleId: recent.articleId,
      channel: recent.channel,
      action: recent.action,
      status: recent.status,
      hasError: recent.hasError,
      createdAt: recent.createdAt,
      updatedAt: recent.updatedAt,
      nextAttemptAt: recent.nextAttemptAt,
      title: articles.title,
      slug: articles.slug,
      processing: sql<boolean>`coalesce(${recent.lockedUntil} > now(), false)`,
      hasRecord: sql<boolean>`${posts.id} is not null`,
      submitted: sql<boolean>`coalesce(${posts.ref} ->> 'submitted' = 'true', false)`,
      confirmed: confirmedPost,
    })
    .from(recent)
    .leftJoin(posts, and(eq(posts.articleId, recent.articleId), eq(posts.channel, recent.channel)))
    .leftJoin(
      articles,
      and(
        eq(articles.id, recent.articleId),
        eq(articles.status, 'published'),
        eq(articles.language, edition),
      ),
    )
    .orderBy(desc(recent.id));

  const seen = new Set<string>();
  const data: SocialDelivery[] = [];
  for (const row of rows) {
    const target = destinations.get(row.channel);
    const key = `${row.articleId}:${row.channel}`;
    if (!target || seen.has(key)) continue;
    seen.add(key);
    const status = deliveryState(row);
    const linked = row.title && row.slug && SLUG_PATTERN.test(row.slug);
    data.push({
      ...target,
      status,
      title: linked ? row.title : null,
      path: linked ? `${localePrefix(target.language)}/article/${row.slug}` : null,
      createdAt: row.createdAt.toISOString(),
      nextAttemptAt:
        (status === 'pending' || status === 'retrying') && !row.processing
          ? row.nextAttemptAt.toISOString()
          : null,
      // A post's createdAt may be the first checkpoint, before Meta published it.
      confirmedAt:
        status === 'confirmed' && row.status === 'done' ? row.updatedAt.toISOString() : null,
    });
    if (data.length === SOCIAL_DELIVERY_LIMIT) break;
  }
  return SocialDeliveriesSchema.parse(
    includeCorrections ? { data, corrections: await correctedPosts() } : { data },
  );
}
