/** Operator-only recovery after a verified rejection of the final publish call.
 * Never schedule on a timer. Neither a timeout nor absence on the public grid
 * constitutes rejection. Normal outbox retries stay conservative. */
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { socialSelection } from './socialSelection';
import { getDb } from '../db/client';
import { RECORD_ID_PATTERN } from '../db/ids';
import {
  findArticleById,
  findArticleByIdForUpdate,
  rowToArticle,
} from '../db/repositories/articleRepository';
import { articleChannelPosts as posts } from '../db/schema/articleChannelPosts';
import { channelJobs as jobs } from '../db/schema/channelJobs';
import type { Env } from '../env';
import { channelPostFor } from './channelPosts';
import { jobsFor } from './jobRepository';
import { checkEditionProfile, THREADS_GRAPH } from './metaIdentity';
import { MAX_ATTEMPTS } from './outbox';

export const ReviewInput = z
  .object({
    language: z.enum(['en', 'es']),
    articleId: z.string().regex(RECORD_ID_PATTERN),
    jobId: z.number().int().positive().safe(),
    mode: z.enum(['inspect', 'resume']),
  })
  .strict();
const identifier = z.string().regex(/^[1-9]\d*$/);
const submitted = z
  .object({
    _pendingDeliveryId: z.number().int().positive(),
    containerId: identifier,
    accountId: identifier,
    language: z.enum(['en', 'es']),
    revision: z.string().datetime(),
    publishAfter: z.number().int().positive().optional(),
    submitted: z.literal(true),
  })
  .strict();
const container = z.object({
  id: identifier,
  status: z.enum(['PUBLISHED', 'FINISHED', 'IN_PROGRESS', 'EXPIRED', 'ERROR']),
});
const timeline = z.object({
  data: z.array(
    z.object({
      id: identifier,
      timestamp: z.string().refine((s) => Number.isFinite(Date.parse(s))),
    }),
  ),
  paging: z.object({ next: z.string().optional() }).optional(),
});
const WAIT_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const GRAPH_TIMEOUT_MS = 10_000;
const PAGE_LIMIT = 100;
const UNCERTAIN = 'Threads publication unconfirmed, reconciliation required';

export async function reviewThreads(
  env: Env,
  input: z.infer<typeof ReviewInput>,
  now: Date = new Date(),
) {
  const { language, articleId, jobId, mode } = ReviewInput.parse(input);
  const channel = `threads:${language}`;
  const [row, history, post] = await Promise.all([
    findArticleById(articleId),
    jobsFor(articleId),
    channelPostFor(articleId, channel),
  ]);
  const job = history.filter((j) => j.channel === channel).at(-1);
  const ref = submitted.safeParse(post?.ref);
  if (
    !row ||
    !post ||
    !ref.success ||
    !job ||
    job.id !== jobId ||
    job.action !== 'publish' ||
    job.status !== 'pending' ||
    job.lastError !== UNCERTAIN ||
    job.lockedUntil !== null ||
    job.attempts < 2 ||
    job.attempts >= MAX_ATTEMPTS ||
    ref.data._pendingDeliveryId !== jobId ||
    ref.data.language !== language
  )
    return { outcome: 'not-pending' };
  const article = rowToArticle(row);
  const first = Date.parse(article.firstPublishedAt ?? article.publishedAt ?? '');
  const age = now.getTime() - first;
  if (
    !Number.isFinite(age) ||
    age < WAIT_MS ||
    age >= DAY_MS ||
    now.getTime() - job.createdAt.getTime() < WAIT_MS ||
    article.status !== 'published' ||
    article.language !== language ||
    !socialSelection(env, language, 'threads').shouldPublish(article)
  )
    return { outcome: 'article-ineligible' };
  const english = language === 'en';
  const enabled = english ? env.THREADS_ENABLED : env.THREADS_ENABLED_ES;
  const accountId = english ? env.THREADS_USER_ID : env.THREADS_USER_ID_ES;
  const token = english ? env.THREADS_ACCESS_TOKEN : env.THREADS_ACCESS_TOKEN_ES;
  if (
    !enabled ||
    !accountId ||
    !token ||
    token === '-' ||
    ref.data.accountId !== accountId ||
    (await checkEditionProfile('threads', { accountId, token }, language)) !== 'verified'
  )
    return { outcome: 'profile-unverified' };

  async function read(path: string): Promise<unknown> {
    const response = await fetch(THREADS_GRAPH + path, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error('Could not verify Threads response');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || 'error' in body)
      throw new Error('Invalid Threads response');
    return body;
  }
  const stage = async () => {
    const result = container.parse(await read(`/${ref.data.containerId}?fields=status`));
    return result.id === ref.data.containerId ? result.status : 'UNKNOWN';
  };
  const status = await stage();
  if (status !== 'FINISHED') return { outcome: status };
  // No post at all since the article went live. Reject partial timelines,
  // including a page exactly at its limit even without a continuation link.
  const page = timeline.parse(
    await read(`/${accountId}/threads?fields=id,timestamp&limit=${PAGE_LIMIT}`),
  );
  if (
    page.paging?.next ||
    page.data.length >= PAGE_LIMIT ||
    page.data.some((p) => Date.parse(p.timestamp) >= first - 1000)
  )
    return { outcome: 'check-timeline' };
  if ((await stage()) !== 'FINISHED') return { outcome: 'status-changed' };
  if (mode === 'inspect')
    return { outcome: 'eligible', updated: ref.data.revision !== article.updatedAt };

  // Never hold locks across HTTP. Compare again under the same locking order
  // as checkpoint writes. A competing worker, change or withdrawal wins.
  return getDb().transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), isNull(jobs.lockedUntil)))
      .for('update');
    if (
      locked?.status !== 'pending' ||
      locked.attempts !== job.attempts ||
      locked.lastError !== UNCERTAIN ||
      locked.updatedAt.getTime() !== job.updatedAt.getTime()
    )
      return { outcome: 'job-changed' };
    const current = await findArticleByIdForUpdate(tx, articleId);
    if (current?.status !== 'published' || current.updatedAt.getTime() !== row.updatedAt.getTime())
      return { outcome: 'article-changed' };
    const [later] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.channel, channel), eq(jobs.articleId, articleId), gt(jobs.id, jobId)))
      .limit(1);
    if (later) return { outcome: 'job-changed' };
    const [saved] = await tx
      .update(posts)
      .set({ ref: { ...post.ref, submitted: false } })
      .where(and(eq(posts.id, post.id), eq(posts.ref, post.ref)))
      .returning({ id: posts.id });
    if (!saved) return { outcome: 'receipt-changed' };
    // Keep both the lease generation and original revision. If editors
    // changed the article, the worker must render the corrected version.
    await tx
      .update(jobs)
      .set({ nextAttemptAt: now, lastError: null, updatedAt: now })
      .where(eq(jobs.id, jobId));
    return { outcome: 'resumed' };
  });
}
