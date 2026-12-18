import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { getDb } from '../../db/client';
import { newRecordId } from '../../db/ids';
import { articleChannelPosts } from '../../db/schema/articleChannelPosts';
import { articles } from '../../db/schema/articles';
import { channelJobs } from '../../db/schema/channelJobs';
import type { Env } from '../../env';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';
import { claimDueJobs } from '../jobRepository';
import { THREADS_GRAPH } from '../metaIdentity';
import { reviewThreads } from '../reviewThreads';

const now = new Date('2026-12-18T18:30:00.000Z');
const minute = 60_000;
const uncertain = 'Threads publication unconfirmed, reconciliation required';
const env = {
  THREADS_ENABLED: true,
  THREADS_USER_ID: '123',
  THREADS_ACCESS_TOKEN: 'test-en',
  THREADS_ENABLED_ES: true,
  THREADS_USER_ID_ES: '456',
  THREADS_ACCESS_TOKEN_ES: 'test-es',
  CDN_BASE_URL: 'https://cdn.example.test',
} as Env;

let database: TestDatabase;
beforeAll(async () => {
  database = await useTestDatabase();
});
beforeEach(async () => {
  await database.truncateAll();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => database.drop());

type Edition = 'en' | 'es';
interface FixtureOptions {
  ageMinutes?: number;
  lease?: boolean;
  delivered?: boolean;
  attempts?: number;
  featured?: number;
  lastError?: string;
  stale?: boolean;
}

async function fixture(language: Edition, options: FixtureOptions = {}) {
  const db = getDb();
  const createdAt = new Date(now.getTime() - (options.ageMinutes ?? 15) * minute);
  const articleId = newRecordId(createdAt);
  const channel = `threads:${language}`;
  const accountId = language === 'en' ? '123' : '456';
  await db.insert(articles).values({
    id: articleId,
    translationGroupId: articleId,
    title: 'Stock markets',
    slug: 'stock-markets',
    language,
    category: 'Markets',
    author: 'A writer',
    body: 'Market news.',
    status: 'published',
    featured: options.featured ?? 1,
    heroImage: { url: 'https://cdn.example.test/articles/stock.jpg', alt: 'A stock exchange' },
    createdAt,
    updatedAt: options.stale ? new Date(createdAt.getTime() + minute) : createdAt,
    publishedAt: createdAt,
    firstPublishedAt: createdAt,
  });
  const [job] = await db
    .insert(channelJobs)
    .values({
      articleId,
      channel,
      action: 'publish',
      attempts: options.attempts ?? 4,
      status: options.delivered ? 'done' : 'pending',
      lastError: options.delivered ? null : (options.lastError ?? uncertain),
      lockedUntil: options.lease ? new Date(now.getTime() + minute) : null,
      nextAttemptAt: new Date(now.getTime() + minute),
      createdAt,
      updatedAt: createdAt,
    })
    .returning();
  if (!job) throw new Error('Missing test job');
  const ref = options.delivered
    ? { accountId, language, mediaId: '789' }
    : {
        _pendingDeliveryId: job.id,
        accountId,
        language,
        containerId: '567',
        revision: createdAt.toISOString(),
        submitted: true,
      };
  await db.insert(articleChannelPosts).values({ articleId, channel, ref, createdAt });
  return { articleId, jobId: job.id, language };
}

async function snapshot() {
  const db = getDb();
  return {
    jobs: await db.select().from(channelJobs),
    posts: await db.select().from(articleChannelPosts),
    articles: await db.select().from(articles),
  };
}

interface Remote {
  wrongProfile?: boolean;
  status?: string;
  finalStatus?: string;
  recentPost?: boolean;
  failedFeed?: boolean;
  partialFeed?: boolean;
  beforeFinalRead?: () => Promise<void>;
}

function graph(language: Edition, remote: Remote = {}) {
  const id = language === 'en' ? '123' : '456';
  const username = language === 'en' ? 'globalworldjournal' : 'gwj_es';
  const data = remote.recentPost ? [{ id: '789', timestamp: now.toISOString() }] : [];
  const paging = remote.partialFeed ? { next: 'next-page' } : undefined;
  const spy = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected Graph request'))
    .mockResolvedValueOnce(
      Response.json({ id, username: remote.wrongProfile ? 'other' : username }),
    )
    .mockResolvedValueOnce(Response.json({ id: '567', status: remote.status ?? 'FINISHED' }))
    .mockResolvedValueOnce(
      Response.json({ data, paging }, { status: remote.failedFeed ? 503 : 200 }),
    )
    .mockImplementationOnce(
      Object.assign(
        async () => {
          await remote.beforeFinalRead?.();
          return Response.json({ id: '567', status: remote.finalStatus ?? 'FINISHED' });
        },
        { preconnect: fetch.preconnect },
      ),
    );
  return (complete = false) => {
    const paths = ['/me', '/567', `/${id}/threads`, '/567'];
    const fields = ['id,username', 'status', 'id,timestamp', 'status'];
    if (complete) expect(spy.mock.calls).toHaveLength(paths.length);
    for (const [index, [url, options]] of spy.mock.calls.entries()) {
      const target = new URL(String(url));
      expect(options?.method ?? 'GET').toBe('GET');
      expect(options?.body).toBeUndefined();
      expect(target.origin + target.pathname).toBe(THREADS_GRAPH + paths[index]);
      expect(target.searchParams.get('fields')).toBe(fields[index] ?? '');
      if (index === 2) expect(target.searchParams.get('limit')).toBe('100');
      expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer test-${language}`);
      expect(target.searchParams.has('access_token')).toBe(false);
    }
  };
}

describe('operator review of a rejected Threads publication', () => {
  it.each([false, true])(
    'inspects twice without writing and reports article edits (edited=%s)',
    async (stale) => {
      const input = await fixture('en', { stale });
      const before = await snapshot();
      const checkReads = graph(input.language);
      const result = await reviewThreads(env, { ...input, mode: 'inspect' }, now);
      expect(result).toMatchObject({ outcome: 'eligible', updated: stale });
      expect(await snapshot()).toEqual(before);
      checkReads(true);
    },
  );

  it.each([false, true])(
    'retains the container, attempts and original revision on resume (edited=%s)',
    async (stale) => {
      const input = await fixture('es', { stale });
      const before = await snapshot();
      const checkReads = graph(input.language);
      const result = await reviewThreads(env, { ...input, mode: 'resume' }, now);
      expect(result.outcome).toBe('resumed');
      checkReads(true);
      const after = await snapshot();
      expect(after.articles).toEqual(before.articles);
      expect(after.jobs).toHaveLength(1);
      expect(after.jobs[0]).toMatchObject({
        id: input.jobId,
        articleId: input.articleId,
        action: 'publish',
        channel: 'threads:es',
        status: 'pending',
        attempts: 4,
        lockedUntil: null,
        lastError: null,
      });
      expect(after.jobs[0]?.nextAttemptAt.getTime() ?? Infinity).toBeLessThanOrEqual(now.getTime());
      expect(after.posts).toEqual(
        before.posts.map((post) => ({
          ...post,
          ref: { ...post.ref, submitted: false },
        })),
      );
    },
  );

  it('leaves a newer delivery attempt intact if a worker acquires a lease during review', async () => {
    const input = await fixture('en');
    const before = await snapshot();
    const claimedAt = new Date(now.getTime() + minute);
    const checkReads = graph(input.language, {
      async beforeFinalRead() {
        await claimDueJobs(claimedAt, 1, minute);
      },
    });
    const result = await reviewThreads(env, { ...input, mode: 'resume' }, now);
    expect(result.outcome).toBe('job-changed');
    checkReads(true);
    const after = await snapshot();
    expect(after.jobs).toEqual(
      before.jobs.map((job) => ({
        ...job,
        attempts: 5,
        lockedUntil: new Date(claimedAt.getTime() + minute),
        updatedAt: claimedAt,
      })),
    );
    expect(after.posts).toEqual(before.posts);
    expect(after.articles).toEqual(before.articles);
  });

  const blocked: [string, FixtureOptions, Remote][] = [
    ['a different profile', {}, { wrongProfile: true }],
    ['a recent attempt', { ageMinutes: 9 }, {}],
    ['an expired container', { ageMinutes: 25 * 60 }, {}],
    ['an active lease', { lease: true }, {}],
    ['a completed delivery', { delivered: true }, {}],
    ['a single attempt', { attempts: 1 }, {}],
    ['a different failure', { lastError: 'Threads network request failed' }, {}],
    ['an unfeatured story', { featured: 0 }, {}],
    ['a published container', {}, { status: 'PUBLISHED' }],
    ['unfinished processing', {}, { status: 'IN_PROGRESS' }],
    ['processing failure', {}, { status: 'ERROR' }],
    ['a newer post on the account', {}, { recentPost: true }],
    ['a failed feed lookup', {}, { failedFeed: true }],
    ['an incomplete timeline', {}, { partialFeed: true }],
    ['publication between the two checks', {}, { finalStatus: 'PUBLISHED' }],
  ];
  it.each(blocked)('leaves every record untouched on %s', async (_label, options, remote) => {
    const input = await fixture('en', options);
    const before = await snapshot();
    const checkReads = graph(input.language, remote);
    const result = await reviewThreads(env, { ...input, mode: 'resume' }, now).catch(() => ({
      outcome: 'rejected',
    }));
    expect(['eligible', 'resumed']).not.toContain(result.outcome);
    expect(await snapshot()).toEqual(before);
    checkReads();
  });
});
