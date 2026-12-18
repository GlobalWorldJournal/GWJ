import { and, eq, exists } from 'drizzle-orm';
import { getDb } from '../db/client';
import { findArticleByIdForUpdate, type Executor } from '../db/repositories/articleRepository';
import { articleChannelPosts, type ArticleChannelPostRow } from '../db/schema/articleChannelPosts';
import { channelJobs, type ChannelJobRow } from '../db/schema/channelJobs';
import { currentAttempt } from './jobRepository';

/**
 * Record (or update) that `channel` successfully delivered `articleId`, with
 * `ref` carrying whatever that channel needs to retract it later. `ON CONFLICT`
 * on the one (articleId, channel) a delivery can ever hold, not catch-and-reread
 * — the same idempotent-insert discipline the rest of the backend uses.
 */
export async function recordChannelPost(
  articleId: string,
  channel: string,
  ref: Record<string, unknown>,
  executor: Executor = getDb(),
): Promise<void> {
  await executor
    .insert(articleChannelPosts)
    .values({ articleId, channel, ref })
    .onConflictDoUpdate({
      target: [articleChannelPosts.articleId, articleChannelPosts.channel],
      set: { ref },
    });
}

/**
 * A checkpoint occupies the same unique slot as the eventual delivery. Fence
 * writers by attempt so a worker that lost its lease cannot overwrite progress
 * or publish a second container. Never hold a transaction open across HTTP.
 */
export async function saveDeliveryProgress(
  job: ChannelJobRow,
  ref: Record<string, unknown>,
  pendingRevision?: string,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [active] = await tx
      .select({ id: channelJobs.id })
      .from(channelJobs)
      .where(currentAttempt(job))
      .for('update');
    if (!active) throw new Error('Delivery attempt superseded');
    if (pendingRevision !== undefined) {
      const article = await findArticleByIdForUpdate(tx, job.articleId);
      if (article?.status !== 'published' || article.updatedAt.toISOString() !== pendingRevision) {
        throw new Error('Article changed during delivery');
      }
      await recordChannelPost(
        job.articleId,
        job.channel,
        { ...ref, _pendingDeliveryId: job.id },
        tx,
      );
    } else {
      await recordChannelPost(job.articleId, job.channel, ref, tx);
    }
  });
}

/** Drop only the exact unsubmitted checkpoint observed by this worker. */
export async function cancelUnsubmittedDelivery(
  job: ChannelJobRow,
  post: ArticleChannelPostRow,
): Promise<void> {
  if (post.ref._pendingDeliveryId !== job.id || post.ref.submitted !== false) {
    throw new Error('Unresolved delivery, reconciliation required');
  }
  const db = getDb();
  const removed = await db
    .delete(articleChannelPosts)
    .where(
      and(
        eq(articleChannelPosts.id, post.id),
        eq(articleChannelPosts.ref, post.ref),
        exists(db.select({ id: channelJobs.id }).from(channelJobs).where(currentAttempt(job))),
      ),
    )
    .returning({ id: articleChannelPosts.id });
  if (!removed.length) throw new Error('Delivery attempt superseded');
}

/** Every channel delivery recorded for one article (used to fan out a retraction). */
export async function channelPostsFor(articleId: string): Promise<ArticleChannelPostRow[]> {
  return getDb()
    .select()
    .from(articleChannelPosts)
    .where(eq(articleChannelPosts.articleId, articleId));
}

/** Drop one article's recorded deliveries once retraction has been attempted. */
export async function removeChannelPosts(articleId: string): Promise<void> {
  await getDb().delete(articleChannelPosts).where(eq(articleChannelPosts.articleId, articleId));
}

/** The recorded delivery of one article on one channel, if any. */
export async function channelPostFor(
  articleId: string,
  channel: string,
  attempt?: ChannelJobRow,
): Promise<ArticleChannelPostRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(articleChannelPosts)
    .where(
      and(
        eq(articleChannelPosts.articleId, articleId),
        eq(articleChannelPosts.channel, channel),
        attempt &&
          exists(
            db.select({ id: channelJobs.id }).from(channelJobs).where(currentAttempt(attempt)),
          ),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Forget one channel's delivery of an article once it has been retracted. */
export async function removeChannelPost(
  articleId: string,
  channel: string,
  postId?: number,
): Promise<void> {
  await getDb()
    .delete(articleChannelPosts)
    .where(
      and(
        eq(articleChannelPosts.articleId, articleId),
        eq(articleChannelPosts.channel, channel),
        postId === undefined ? undefined : eq(articleChannelPosts.id, postId),
      ),
    );
}
