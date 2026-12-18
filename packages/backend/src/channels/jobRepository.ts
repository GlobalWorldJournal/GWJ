import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../db/client';
import type { Executor } from '../db/repositories/articleRepository';
import { channelJobs, type ChannelJobAction, type ChannelJobRow } from '../db/schema/channelJobs';

export interface NewChannelJob {
  articleId: string;
  channel: string;
  action: ChannelJobAction;
}

// Let feed publication settle and older workers finish rolling off before they
// can claim an unfamiliar Story job. All other jobs use the immediate DB default.
const storyChannels = new Set(['instagram-story:en', 'instagram-story:es']);

/** Queue jobs — called inside the transaction of the article change they follow. */
export async function enqueueJobs(
  executor: Executor,
  jobs: readonly NewChannelJob[],
): Promise<void> {
  if (jobs.length === 0) return;
  await executor
    .insert(channelJobs)
    .values(
      jobs.map((job) =>
        job.action === 'publish' && storyChannels.has(job.channel)
          ? { ...job, nextAttemptAt: sql`now() + interval '10 minutes'` }
          : job,
      ),
    );
}

/**
 * Lease up to `limit` due jobs for `leaseMs`. Safe across backend tasks: rows
 * another worker is claiming are skipped (FOR UPDATE SKIP LOCKED), and a job
 * whose lease expired (its worker died) becomes claimable again. A job waits
 * while an EARLIER job for the same article and channel is still pending, so a
 * retraction never overtakes the publish it undoes.
 */
export async function claimDueJobs(
  now: Date,
  limit: number,
  leaseMs: number,
): Promise<ChannelJobRow[]> {
  const db = getDb();
  const earlier = alias(channelJobs, 'earlier');
  const due = db
    .select({ id: channelJobs.id })
    .from(channelJobs)
    .where(
      and(
        eq(channelJobs.status, 'pending'),
        lte(channelJobs.nextAttemptAt, now),
        or(isNull(channelJobs.lockedUntil), lte(channelJobs.lockedUntil, now)),
        sql`not exists (${db
          .select({ one: sql`1` })
          .from(earlier)
          .where(
            and(
              eq(earlier.articleId, channelJobs.articleId),
              eq(earlier.channel, channelJobs.channel),
              lt(earlier.id, channelJobs.id),
              eq(earlier.status, 'pending'),
            ),
          )})`,
      ),
    )
    .orderBy(asc(channelJobs.id))
    .limit(limit)
    .for('update', { skipLocked: true });
  const claimed = await db
    .update(channelJobs)
    .set({
      lockedUntil: new Date(now.getTime() + leaseMs),
      attempts: sql`${channelJobs.attempts} + 1`,
      updatedAt: now,
    })
    .where(inArray(channelJobs.id, due))
    .returning();
  return claimed.sort((a, b) => a.id - b.id);
}

/** A resumed delivery must never release or complete a newer worker's lease. */
export function currentAttempt(job: number | ChannelJobRow) {
  if (typeof job === 'number') return eq(channelJobs.id, job);
  return and(
    eq(channelJobs.id, job.id),
    eq(channelJobs.attempts, job.attempts),
    eq(channelJobs.status, 'pending'),
  );
}

export async function completeJob(job: number | ChannelJobRow): Promise<void> {
  await getDb()
    .update(channelJobs)
    .set({ status: 'done', lockedUntil: null, lastError: null, updatedAt: new Date() })
    .where(currentAttempt(job));
}

/** Waiting is normal progress. Keep attempts monotonic to fence stale workers. */
export async function deferJob(job: ChannelJobRow, nextAttemptAt: Date): Promise<void> {
  await getDb()
    .update(channelJobs)
    .set({ lockedUntil: null, lastError: null, nextAttemptAt, updatedAt: new Date() })
    .where(currentAttempt(job));
}

/** Release a failed attempt for another try at `nextAttemptAt`. */
export async function retryJob(
  job: number | ChannelJobRow,
  error: string,
  nextAttemptAt: Date,
): Promise<void> {
  await getDb()
    .update(channelJobs)
    .set({ lockedUntil: null, lastError: error, nextAttemptAt, updatedAt: new Date() })
    .where(currentAttempt(job));
}

/** Give up on a job (out of attempts, or it can never succeed). */
export async function failJob(job: number | ChannelJobRow, error: string): Promise<void> {
  await getDb()
    .update(channelJobs)
    .set({ status: 'failed', lockedUntil: null, lastError: error, updatedAt: new Date() })
    .where(currentAttempt(job));
}

/** Every job queued for an article, oldest first (tests and diagnostics). */
export async function jobsFor(articleId: string): Promise<ChannelJobRow[]> {
  return getDb()
    .select()
    .from(channelJobs)
    .where(eq(channelJobs.articleId, articleId))
    .orderBy(asc(channelJobs.id));
}
