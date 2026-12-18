import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { instagramFeed } from '../../db/repositories/instagramFeedRepository';
import type { Env } from '../../env';
import { articleService } from '../../services/articleService';
import { type TestDatabase, useTestDatabase } from '../../test/postgres';
import { channelPostFor, recordChannelPost } from '../channelPosts';
import { instagramChannels, instagramStoryChannels } from '../instagramChannel';
import { jobsFor } from '../jobRepository';
import { processDueJobs } from '../outbox';
import { planDeliveries, registerChannels } from '../registry';

const CDN = 'https://cdn.example.test';
const CARD = `${CDN}/articles/social-cards/vertical.jpg`;
const heroImage = { url: `${CDN}/articles/bridge.jpg`, alt: 'A bridge' };
const profiles = [
  { id: '11', username: 'globalworldjournal' },
  { id: '22', username: 'gwj_es' },
];
const STORY_DELAY = 10 * 60_000;
const GRAPH = 'https://graph.facebook.com/v27.0';
const storyChannel = 'instagram-story:en';
let db: TestDatabase;
let unregister: () => void = () => undefined;
let graph: ReturnType<typeof vi.spyOn<typeof globalThis, 'fetch'>>;

beforeAll(async () => {
  db = await useTestDatabase();
});

beforeEach(async () => {
  await db.truncateAll();
  graph = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});

afterEach(() => {
  unregister();
  graph.mockRestore();
});

afterAll(async () => {
  await db.drop();
});

function fixture(overrides: Partial<Env> = {}) {
  const env = {
    CDN_BASE_URL: CDN,
    INSTAGRAM_ACCOUNT_ID: '11',
    INSTAGRAM_ACCOUNT_ID_ES: '22',
    INSTAGRAM_ACCESS_TOKEN: 'grant-en',
    INSTAGRAM_ACCESS_TOKEN_ES: 'grant-es',
    FACEBOOK_PAGE_TOKEN: 'page-en',
    FACEBOOK_PAGE_TOKEN_ES: 'page-es',
    INSTAGRAM_ACCOUNT_ID_FR: '33',
    FACEBOOK_PAGE_TOKEN_FR: 'page-fr',
    ...overrides,
  } as Env;
  const storeImage = vi.fn(async () => ({ url: CARD, variants: [] }));
  const render = vi.fn(async () => Buffer.from('story'));
  const feeds = instagramChannels(env, { storeImage }, async () => Buffer.from('feed'));
  const stories = instagramStoryChannels(env, { storeImage }, render);
  const channels = [...feeds, ...stories];
  const channel = stories.find((c) => c.name === storyChannel);
  if (!channel) throw new Error('Missing Story channel');
  return { channel, channels, feeds, stories, render, storeImage };
}

function publish(language: 'en' | 'es' = 'en') {
  const title = language === 'es' ? 'Abre el puente' : 'Bridge opens';
  return articleService.create({
    language,
    title,
    body: title,
    author: 'Eleanor Vance',
    category: 'World',
    status: 'published',
    featured: 1,
    heroImage,
    tags: [],
    seo: {},
  });
}

function graphReply(...responses: object[]) {
  for (const response of responses) graph.mockResolvedValueOnce(Response.json(response));
}

describe('Instagram Stories', () => {
  it('only plans featured photos for verified editions with their own Unified Login grant', () => {
    const featured = { featured: 1, heroImage };
    const { stories } = fixture();
    expect(planDeliveries(stories, 'en', 'publish', featured)).toEqual([storyChannel]);
    expect(planDeliveries(stories, 'es', 'publish', featured)).toEqual(['instagram-story:es']);
    expect(planDeliveries(stories, 'fr', 'publish', featured)).toEqual([]);
    expect(planDeliveries(stories, 'en', 'publish', { featured: 1 })).toEqual([]);
    expect(planDeliveries(stories, 'en', 'publish', { featured: 0, heroImage })).toEqual([]);
    expect(planDeliveries(stories, 'en', 'update', featured)).toEqual([]);
    for (const overrides of [
      { INSTAGRAM_ACCESS_TOKEN: undefined },
      { INSTAGRAM_ACCESS_TOKEN: 'grant-es' },
      { INSTAGRAM_ACCOUNT_ID: '22' },
    ]) {
      expect(planDeliveries(fixture(overrides).stories, 'en', 'publish', featured)).toEqual([]);
    }
  });

  for (const [language, accountId] of [
    ['en', '11'],
    ['es', '22'],
  ] as const) {
    it(`delays only the ${language} Story, resumes its container and keeps the bio feed separate`, async () => {
      const { channels, render, storeImage } = fixture();
      unregister = registerChannels(channels);
      const article = await publish(language);
      const [feedJob, storyJob] = await jobsFor(article.id);
      if (!feedJob || !storyJob) throw new Error('Missing delivery');
      expect(feedJob.channel).toBe(`instagram:${language}`);
      expect(feedJob.nextAttemptAt.getTime()).toBe(feedJob.createdAt.getTime());
      expect(storyJob.channel).toBe(`instagram-story:${language}`);
      expect(storyJob.nextAttemptAt.getTime() - storyJob.createdAt.getTime()).toBe(STORY_DELAY);
      const later = new Date(storyJob.nextAttemptAt.getTime() + 1);
      graphReply(
        { data: profiles },
        { id: '31' },
        { status_code: 'FINISHED' },
        { id: '41' },
        { data: profiles },
        { id: '32' },
        { status_code: 'IN_PROGRESS' },
        { data: profiles },
        { id: '32', status_code: 'FINISHED' },
        { id: '42' },
      );
      expect(await processDueJobs(channels, new Date(later.getTime() - 100))).toBe(1);
      expect(render).not.toHaveBeenCalled();
      expect(await processDueJobs(channels, later)).toBe(1);
      const identity = { language, accountId, unifiedLogin: true };
      expect((await channelPostFor(article.id, storyJob.channel))?.ref).toMatchObject({
        ...identity,
        story: true,
        containerId: '32',
        submitted: false,
        _pendingDeliveryId: storyJob.id,
      });
      expect(await processDueJobs(channels, new Date(later.getTime() + 61_000))).toBe(1);
      expect(render).toHaveBeenCalledTimes(1);
      expect(storeImage).toHaveBeenLastCalledWith(
        Buffer.from('story'),
        'instagram-story.jpg',
        'image/jpeg',
        'articles/social-cards/',
      );
      const [url, request] = graph.mock.calls[5] ?? [];
      expect(url).toBe(`${GRAPH}/${accountId}/media`);
      expect(request?.headers).toEqual({ Authorization: `Bearer grant-${language}` });
      expect(Object.fromEntries(new URLSearchParams(String(request?.body)))).toEqual({
        image_url: CARD,
        media_type: 'STORIES',
      });
      expect(graph.mock.calls[9]?.[0]).toBe(`${GRAPH}/${accountId}/media_publish`);
      expect(String(graph.mock.calls[9]?.[1]?.body)).toBe('creation_id=32');
      expect((await channelPostFor(article.id, feedJob.channel))?.ref).toEqual({
        ...identity,
        mediaId: '41',
      });
      const post = await channelPostFor(article.id, storyJob.channel);
      expect(post?.ref).toMatchObject({ ...identity, story: true, mediaId: '42' });
      expect(post?.ref._pendingDeliveryId).toBeUndefined();
      expect((await instagramFeed(language)).data.map((a) => a.slug)).toEqual([article.slug]);
      await articleService.update(article.id, { featured: 0 });
      expect(await jobsFor(article.id)).toHaveLength(2);
      await articleService.unpublish(article.id);
      const undo = (await jobsFor(article.id)).find(
        (j) => j.channel === storyJob.channel && j.action === 'retract',
      );
      expect(undo?.nextAttemptAt).toEqual(undo?.createdAt);
      expect(undo).toBeDefined();
    });
  }

  it('waits for a confirmed feed post, rejects a wrong account and leaves archived stories alone', async () => {
    const { channel, render } = fixture();
    const article = await publish();
    const context = { deliveryId: 1, checkpoint: vi.fn(async () => undefined) };
    for (const ref of [
      { accountId: '11', language: 'en', unifiedLogin: true, _pendingDeliveryId: 5 },
      { accountId: '22', language: 'en', unifiedLogin: true, mediaId: '99' },
    ]) {
      await recordChannelPost(article.id, 'instagram:en', ref);
      await expect(channel.publish(article, context)).rejects.toThrow('profile feed');
    }
    await channel.publish({ ...article, firstPublishedAt: '2020-01-01T00:00:00Z' }, context);
    await channel.publish({ ...article, featured: 0 }, context);
    expect(render).not.toHaveBeenCalled();
    expect(graph).not.toHaveBeenCalled();
  });

  it('rejects a switched profile before rendering or uploading the Story', async () => {
    const { stories, render } = fixture();
    unregister = registerChannels(stories);
    graphReply({ data: [{ id: '11', username: 'gwj_es' }] });
    const article = await publish();
    await processDueJobs(stories, new Date(Date.now() + STORY_DELAY + 1_000));
    expect((await jobsFor(article.id))[0]?.lastError).toBe(
      'Social account check failed: wrong_account',
    );
    expect(render).not.toHaveBeenCalled();
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it('never confuses checkpoints across formats or resubmits after an ambiguous response', async () => {
    const { channel, feeds } = fixture();
    const feed = feeds.find((c) => c.name === 'instagram:en');
    if (!feed) throw new Error('Missing feed channel');
    const article = await publish();
    const identity = { accountId: '11', language: 'en', unifiedLogin: true };
    const state = { ...identity, containerId: '35', revision: article.updatedAt, submitted: false };
    const pending = { ...state, story: true };
    const context = { deliveryId: 7, checkpoint: vi.fn(async () => undefined) };
    await expect(feed.publish(article, { ...context, pending })).rejects.toThrow('does not match');
    await expect(channel.publish(article, { ...context, pending: state })).rejects.toThrow(
      'does not match',
    );
    await recordChannelPost(article.id, 'instagram:en', { ...identity, mediaId: '99' });
    graphReply({ status_code: 'FINISHED' });
    await expect(channel.publish(article, { ...context, pending })).rejects.toThrow(
      'network request failed',
    );
    const submitted = { ...pending, submitted: true };
    expect(context.checkpoint).toHaveBeenCalledWith(submitted);
    await expect(channel.publish(article, { ...context, pending: submitted })).rejects.toThrow(
      'reconciliation',
    );
    const receipt = {
      ...identity,
      story: true,
      mediaId: '90',
      publishedAt: new Date().toISOString(),
    };
    await expect(channel.retract?.(receipt)).rejects.toThrow('manual withdrawal');
    await channel.retract?.({ ...receipt, publishedAt: '2020-01-01T00:00:00Z' });
    expect(graph).toHaveBeenCalledTimes(2);
  });
});
