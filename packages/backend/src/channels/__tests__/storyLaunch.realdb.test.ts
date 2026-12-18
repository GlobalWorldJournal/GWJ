import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { getDb } from '../../db/client';
import { newRecordId } from '../../db/ids';
import { articles } from '../../db/schema/articles';
import { channelJobs } from '../../db/schema/channelJobs';
import type { Env } from '../../env';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';
import { channelPostsFor, recordChannelPost } from '../channelPosts';
import { jobsFor } from '../jobRepository';
import { INSTAGRAM_UNIFIED_GRAPH } from '../metaIdentity';
import { storyLaunch } from '../storyLaunch';

const now = new Date('2026-12-18T18:30:00.000Z');
const minute = 60_000;
const profiles = [
  { id: '11', username: 'globalworldjournal' },
  { id: '22', username: 'gwj_es' },
];
const env = {
  INSTAGRAM_ACCOUNT_ID: '11',
  INSTAGRAM_ACCOUNT_ID_ES: '22',
  INSTAGRAM_ACCESS_TOKEN: 'grant-en',
  INSTAGRAM_ACCESS_TOKEN_ES: 'grant-es',
} as Env;
const live = {
  id: '42',
  permalink: 'https://www.instagram.com/stories/gwj_es/1234567890123456789/',
};
let db: TestDatabase;
let graph: ReturnType<typeof vi.spyOn<typeof globalThis, 'fetch'>>;
beforeAll(async () => {
  db = await useTestDatabase();
});
beforeEach(async () => {
  await db.truncateAll();
  graph = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected Graph request'));
});
afterEach(() => graph.mockRestore());
afterAll(async () => db.drop());

type Edition = 'en' | 'es';
interface Fixture {
  age?: number;
  featured?: number;
  noPhoto?: boolean;
  feed?: 'missing' | 'wrong' | 'withdrawing';
}

async function fixture(language: Edition, options: Fixture = {}) {
  const articleId = newRecordId(now);
  const firstPublishedAt = new Date(now.getTime() - (options.age ?? 15) * minute);
  const updatedAt = new Date(now.getTime() - minute);
  await getDb()
    .insert(articles)
    .values({
      id: articleId,
      translationGroupId: articleId,
      language,
      title: 'Bridge opens',
      slug: 'bridge-opens',
      category: 'World',
      author: 'A writer',
      body: 'A bridge opens.',
      status: 'published',
      featured: options.featured ?? 1,
      heroImage: options.noPhoto
        ? null
        : { url: 'https://cdn.example.test/articles/bridge.jpg', alt: 'Bridge' },
      createdAt: firstPublishedAt,
      firstPublishedAt,
      publishedAt: firstPublishedAt,
      updatedAt,
    });
  const channel = `instagram:${language}`;
  if (options.feed !== 'missing') {
    const accountId = language === 'es' ? '22' : '11';
    await recordChannelPost(articleId, channel, {
      language,
      accountId: options.feed === 'wrong' ? '33' : accountId,
      unifiedLogin: true,
      mediaId: '41',
    });
    if (options.feed === 'withdrawing') {
      await getDb().insert(channelJobs).values({ articleId, channel, action: 'retract' });
    }
  }
  return { articleId, language, revision: updatedAt.toISOString(), mode: 'queue' as const };
}

function respond(stories: unknown = { data: [] }, accounts = profiles) {
  graph.mockImplementation(
    Object.assign(
      async (url: Parameters<typeof fetch>[0]) => {
        const profile = String(url).includes('/me/assigned_instagram_accounts');
        return Response.json(profile ? { data: accounts } : stories);
      },
      { preconnect: fetch.preconnect },
    ),
  );
}

async function snapshot(id: string) {
  return {
    jobs: await jobsFor(id),
    posts: await channelPostsFor(id),
    articles: await getDb().select().from(articles),
  };
}

describe('single Instagram Story for an approved article', () => {
  it('inspects without writing and checks the English grant and Story list via GET', async () => {
    const input = await fixture('en', { age: 10 });
    const before = await snapshot(input.articleId);
    respond();
    expect((await storyLaunch(env, { ...input, mode: 'inspect' }, now)).outcome).toBe('eligible');
    expect(await snapshot(input.articleId)).toEqual(before);
    expect(graph.mock.calls).toHaveLength(2);
    for (const [url, options] of graph.mock.calls) {
      const target = new URL(String(url));
      expect(options?.method ?? 'GET').toBe('GET');
      expect(options?.body).toBeUndefined();
      expect(target.searchParams.has('access_token')).toBe(false);
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer grant-en');
    }
    const list = new URL(String(graph.mock.calls[1]?.[0]));
    expect(list.origin + list.pathname).toBe(`${INSTAGRAM_UNIFIED_GRAPH}/11/stories`);
    expect(list.searchParams.get('fields')).toBe('id,permalink');
  });

  it('queues exactly one immediately due Spanish Story across concurrent requests', async () => {
    const input = await fixture('es');
    const before = await snapshot(input.articleId);
    respond();
    const results = await Promise.all([storyLaunch(env, input, now), storyLaunch(env, input, now)]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['existing', 'queued']);
    const after = await snapshot(input.articleId);
    expect(after.jobs).toHaveLength(1);
    expect(after.jobs[0]).toMatchObject({
      articleId: input.articleId,
      channel: 'instagram-story:es',
      action: 'publish',
      attempts: 0,
      status: 'pending',
    });
    expect(after.jobs[0]?.nextAttemptAt.getTime() ?? Infinity).toBeLessThanOrEqual(now.getTime());
    expect(after.posts).toEqual(before.posts);
    expect(after.articles).toEqual(before.articles);
    for (const [url, options] of graph.mock.calls) {
      expect(options?.method ?? 'GET').toBe('GET');
      expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer grant-es');
      if (String(url).includes('/stories')) expect(String(url)).toContain('/22/stories');
    }
  });

  it('recognizes a live Story using its own receipt and Instagram permalink', async () => {
    const input = await fixture('es');
    await recordChannelPost(input.articleId, 'instagram-story:es', {
      language: 'es',
      accountId: '22',
      unifiedLogin: true,
      story: true,
      mediaId: live.id,
      publishedAt: now.toISOString(),
    });
    const before = await snapshot(input.articleId);
    respond({ data: [live] });
    expect(await storyLaunch(env, { ...input, mode: 'inspect' }, now)).toMatchObject({
      outcome: 'live',
      url: live.permalink,
    });
    expect(await snapshot(input.articleId)).toEqual(before);
  });

  it('never recreates a Story when a checkpoint survives without its job', async () => {
    const input = await fixture('es');
    await recordChannelPost(input.articleId, 'instagram-story:es', {
      language: 'es',
      accountId: '22',
      unifiedLogin: true,
      story: true,
      _pendingDeliveryId: 5,
      submitted: true,
    });
    const before = await snapshot(input.articleId);
    respond();
    expect((await storyLaunch(env, input, now)).outcome).toBe('existing');
    expect(await snapshot(input.articleId)).toEqual(before);
  });

  const blocked: [string, Fixture, string][] = [
    ['within the delay', { age: 9 }, 'article-ineligible'],
    ['at the 24-hour cutoff', { age: 24 * 60 }, 'article-ineligible'],
    ['without a photo', { noPhoto: true }, 'article-ineligible'],
    ['not featured', { featured: 0 }, 'article-ineligible'],
    ['missing feed receipt', { feed: 'missing' }, 'feed-unavailable'],
    ['wrong feed account', { feed: 'wrong' }, 'feed-unavailable'],
    ['withdrawal pending', { feed: 'withdrawing' }, 'feed-unavailable'],
  ];
  it.each(blocked)(
    'leaves the article and outbox intact when %s',
    async (_label, options, outcome) => {
      const input = await fixture('es', options);
      const before = await snapshot(input.articleId);
      respond();
      expect((await storyLaunch(env, input, now)).outcome).toBe(outcome);
      expect(await snapshot(input.articleId)).toEqual(before);
    },
  );

  it('rejects a changed revision and a different language', async () => {
    const input = await fixture('es');
    respond();
    const before = await snapshot(input.articleId);
    for (const change of [{ revision: now.toISOString() }, { language: 'en' as const }]) {
      expect((await storyLaunch(env, { ...input, ...change }, now)).outcome).toBe(
        'article-ineligible',
      );
    }
    expect(await snapshot(input.articleId)).toEqual(before);
  });

  it('rejects a profile mismatch before queuing a delivery', async () => {
    const input = await fixture('es');
    const before = await snapshot(input.articleId);
    respond({ data: [] }, [{ id: '22', username: 'globalworldjournal' }]);
    expect((await storyLaunch(env, input, now)).outcome).toBe('profile-unverified');
    expect(await snapshot(input.articleId)).toEqual(before);
  });

  const responses: [string, unknown, string][] = [
    ['another Story', { data: [live] }, 'check-stories'],
    ['a partial list', { data: [], paging: { next: 'another-page' } }, 'stories-unverified'],
    ['a malformed result', { data: null }, 'stories-unverified'],
    ['a provider error', { data: [], error: { code: 190 } }, 'stories-unverified'],
  ];
  it.each(responses)(
    'never queues when Instagram reports %s',
    async (_label, response, outcome) => {
      const input = await fixture('es');
      const before = await snapshot(input.articleId);
      respond(response);
      expect((await storyLaunch(env, input, now)).outcome).toBe(outcome);
      expect(await snapshot(input.articleId)).toEqual(before);
    },
  );
});
