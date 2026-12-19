import { errorFields, logger } from '../logger';
import { findArticleById, rowToArticle } from '../db/repositories/articleRepository';
import type { ChannelJobRow } from '../db/schema/channelJobs';
import {
  cancelUnsubmittedDelivery,
  channelPostFor,
  recordChannelPost,
  removeChannelPost,
  saveDeliveryProgress,
} from './channelPosts';
import { claimDueJobs, completeJob, deferJob, failJob, retryJob } from './jobRepository';
import { DeliveryWait, type PublishChannel } from './types';

/** How often each backend task looks for due jobs. */
export const OUTBOX_INTERVAL_MS = 5_000;
/** Jobs leased per pass. */
const BATCH_SIZE = 10;
/** A job's lease: if its worker dies, another may take it after this long. */
const LEASE_MS = 5 * 60_000;
/** Attempts before a job is given up on (and logged as an error). */
export const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;

/** 1, 2, 4 … minutes after each failure, capped at six hours. */
export function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

/** Carry out one job against its channel. Throws on a failure worth retrying. */
async function runJob(
  job: ChannelJobRow,
  channel: PublishChannel,
  now: Date,
): Promise<DeliveryWait | undefined> {
  if (job.action === 'retract') {
    // A very late worker must neither retract nor forget a subsequent republication.
    const post = await channelPostFor(
      job.articleId,
      job.channel,
      channel.usesCheckpoints ? job : undefined,
    );
    if (!post) return;
    if (channel.retract) await channel.retract(post.ref);
    await removeChannelPost(
      job.articleId,
      job.channel,
      channel.usesCheckpoints ? post.id : undefined,
    );
    return;
  }
  // publish/update act on the article as it is NOW: a story unpublished, deleted
  // (or moved to an edition this channel does not serve) since the job was
  // queued has nothing left to distribute here.
  const row = await findArticleById(job.articleId);
  if (row?.status !== 'published' || !channel.servesLanguage(row.language)) return;
  const article = rowToArticle(row);
  const post = await channelPostFor(job.articleId, job.channel);
  const pending = channel.usesCheckpoints && post?.ref._pendingDeliveryId !== undefined;
  if (job.action === 'publish') {
    // Already posted (a retry after the post was recorded): nothing to redo.
    if (post && !pending) return;
    if (channel.usesCheckpoints) {
      if (post && post.ref._pendingDeliveryId !== job.id) {
        throw new Error('Unresolved earlier delivery, reconciliation required');
      }
      // Never upload a new photo under the wrong profile. Already-submitted
      // deliveries still need reconciliation, even after an account change.
      if (post?.ref.submitted !== true) {
        if (channel.shouldPublish && !channel.shouldPublish(article)) {
          if (post) await cancelUnsubmittedDelivery(job, post);
          return;
        }
        const until = channel.deferUntil?.(article, now);
        if (until) return new DeliveryWait(until);
        if (channel.checkConnection) {
          const status = await channel.checkConnection();
          if (status !== 'verified') throw new Error(`Social account check failed: ${status}`);
        }
      }
      const ref = await channel.publish(article, {
        deliveryId: job.id,
        pending: post?.ref,
        checkpoint: (progress) => saveDeliveryProgress(job, progress, article.updatedAt),
      });
      if (ref instanceof DeliveryWait) return ref;
      if (ref) await saveDeliveryProgress(job, ref);
      else if (post) await cancelUnsubmittedDelivery(job, post);
      return;
    }
    const ref = await channel.publish(article, { deliveryId: job.id });
    if (ref instanceof DeliveryWait) throw new Error('A deferred delivery needs a checkpoint');
    if (ref) await recordChannelPost(job.articleId, job.channel, ref);
    return;
  }
  if (!post || pending || !channel.update) return;
  const replaced = await channel.update(article, post.ref);
  if (replaced) await recordChannelPost(job.articleId, job.channel, replaced);
}

/**
 * One pass over the outbox: lease the due jobs and run each, in order. Success
 * completes a job; a failure is retried with backoff, then given up on after
 * {@link MAX_ATTEMPTS} (an error log — which the alarm on error lines sees).
 * Returns how many jobs it ran.
 */
export async function processDueJobs(
  channels: readonly PublishChannel[],
  now: Date = new Date(),
): Promise<number> {
  const jobs = await claimDueJobs(now, BATCH_SIZE, LEASE_MS);
  for (const job of jobs) {
    const meta = {
      jobId: job.id,
      articleId: job.articleId,
      channel: job.channel,
      action: job.action,
    };
    const channel = channels.find((c) => c.name === job.channel);
    if (!channel) {
      await failJob(job.id, `no channel named ${job.channel} in this process`);
      logger.error('channel job failed: unknown channel', meta);
      continue;
    }
    const attempt = channel.usesCheckpoints ? job : job.id;
    try {
      const wait = await runJob(job, channel, now);
      if (wait) {
        await deferJob(job, wait.until);
        continue;
      }
      await completeJob(attempt);
      logger.info('channel job done', { ...meta, attempts: job.attempts });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (job.attempts >= MAX_ATTEMPTS) {
        await failJob(attempt, message);
        logger.error('channel job failed for good', {
          ...meta,
          attempts: job.attempts,
          ...errorFields(err),
        });
      } else {
        await retryJob(attempt, message, new Date(now.getTime() + backoffMs(job.attempts)));
        logger.warn('channel job failed; will retry', {
          ...meta,
          attempts: job.attempts,
          error: message,
        });
      }
    }
  }
  return jobs.length;
}

/** Work the outbox every `intervalMs` (no overlapping passes). Returns a stop fn. */
export function startOutboxWorker(
  channels: readonly PublishChannel[],
  intervalMs: number = OUTBOX_INTERVAL_MS,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    processDueJobs(channels)
      .catch((err: unknown) => logger.error('outbox pass failed', errorFields(err)))
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  return () => clearInterval(timer);
}
