import { and, desc, eq, gte, ne, notExists, sql } from 'drizzle-orm';
import { InstagramFeedSchema, type InstagramFeed, type Language } from '@gwj/shared-types';
import { getDb } from '../client';
import { articles } from '../schema/articles';
import { articleChannelPosts as posts } from '../schema/articleChannelPosts';
import { channelJobs } from '../schema/channelJobs';

const FEED_SIZE = 24;

/** The latest Instagram deliveries in this edition, in posting order. */
export async function instagramFeed(language: Language): Promise<InstagramFeed> {
  const db = getDb();
  // A retraction can still be waiting for Meta after an article goes live again.
  const withdrawal = db
    .select({ id: channelJobs.id })
    .from(channelJobs)
    .where(
      and(
        eq(channelJobs.articleId, posts.articleId),
        eq(channelJobs.channel, posts.channel),
        eq(channelJobs.action, 'retract'),
        ne(channelJobs.status, 'done'),
        gte(channelJobs.createdAt, posts.createdAt),
      ),
    );
  const data = await db
    .select({
      slug: articles.slug,
      title: articles.title,
      category: articles.category,
      heroImage: articles.heroImage,
    })
    .from(posts)
    .innerJoin(articles, eq(articles.id, posts.articleId))
    .where(
      and(
        eq(articles.status, 'published'),
        eq(articles.language, language),
        eq(posts.channel, `instagram:${language}`),
        // Legacy deliveries contain only mediaId. A container is never proof of publication.
        sql`(${posts.ref} -> '_pendingDeliveryId') IS NULL`,
        sql`jsonb_typeof(${posts.ref} -> 'mediaId') = 'string'`,
        sql`(${posts.ref} ->> 'mediaId') ~ '^[1-9][0-9]*$'`,
        sql`((${posts.ref} -> 'language') IS NULL OR ${posts.ref} ->> 'language' = ${language})`,
        notExists(withdrawal),
      ),
    )
    .orderBy(desc(posts.createdAt), desc(posts.id))
    .limit(FEED_SIZE);
  return InstagramFeedSchema.parse({ data });
}
