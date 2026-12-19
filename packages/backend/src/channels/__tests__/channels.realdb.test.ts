import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import type { Article, ArticleInput, Language } from '@gwj/shared-types';
import { CATEGORIES, SOCIAL_DELIVERY_LIMIT } from '@gwj/shared-types';
import { loadEnv, resetEnvCache, type Env } from '../../env';
import type { ActivityPubModule } from '../../activitypub';
import { mastodonChannel } from '../mastodonChannel';
import { telegramChannels } from '../telegramChannel';
import { threadsChannels } from '../threadsChannel';
import { registerChannels } from '../registry';
import {
  channelPostFor,
  channelPostsFor,
  recordChannelPost,
  removeChannelPost,
  saveDeliveryProgress,
} from '../channelPosts';
import {
  claimDueJobs,
  completeJob,
  deferJob,
  enqueueJobs,
  failJob,
  jobsFor,
  retryJob,
} from '../jobRepository';
import { backoffMs, MAX_ATTEMPTS, processDueJobs, startOutboxWorker } from '../outbox';
import type { PublishChannel } from '../types';
import { articleService } from '../../services/articleService';
import { recentSocialDeliveries } from '../../db/repositories/socialDeliveryRepository';
import { getDb } from '../../db/client';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';

const DOMAIN = 'globalworldjournal.com';
/** Telegram's reply to a successful send: the message it posted. */
function sentReply(): Response {
  return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: -1 } } }), {
    status: 200,
  });
}

/** The Telegram API calls a fetch spy saw: method name and JSON body. */
function sentCalls(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map(([url, init]) => ({
    method: String(url).split('/').pop(),
    body: JSON.parse(String((init as RequestInit).body)),
  }));
}

/** The delivery context of a direct channel call (no outbox job behind it). */
const DELIVERY = { deliveryId: 1 };

let testDb: TestDatabase;

/** A fabricated published-article DTO; override fields per test (Telegram/Mastodon unit tests). */
function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'a1',
    slug: 'markets-rally-today',
    title: 'Markets Rally',
    deck: 'Stocks surged on fresh optimism.',
    kicker: undefined,
    category: 'Markets',
    language: 'en',
    author: 'Eleanor Vance',
    body: '# Markets\n\nStrong session.',
    heroImage: undefined,
    status: 'published',
    featured: 0,
    tags: [],
    seo: {},
    publishedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

/** Build a validated Env with Telegram config controllable per test. */
function makeEnv(overrides: Record<string, string> = {}): Env {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '4000';
  process.env.DATABASE_URL = testDb.url;
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ADMIN_USERNAME = 'nate';
  process.env.ADMIN_PASSWORD = 'super-secret-pw';
  process.env.AWS_REGION = 'us-east-1';
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  process.env.S3_BUCKET = 'test-bucket';
  process.env.CDN_BASE_URL = 'https://cdn.example.test';
  process.env.CORS_ORIGINS = '';
  process.env.FEDIVERSE_DOMAIN = DOMAIN;
  delete process.env.SOCIAL_PUBLISHING_RULES;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHANNEL;
  delete process.env.TELEGRAM_CHANNEL_ES;
  for (const [key, value] of Object.entries(overrides)) {
    process.env[key] = value;
  }
  resetEnvCache();
  return loadEnv();
}

interface SpyChannel extends PublishChannel {
  published: Article[];
  updated: { article: Article; ref: Record<string, unknown> }[];
  retracted: Record<string, unknown>[];
  deliveryIds: number[];
}

/** A recording channel; `failPublish` makes its first N publishes reject. */
function spyChannel(
  name: string,
  opts: {
    enabled?: boolean;
    languages?: Language[] | 'all';
    failPublish?: number;
    ref?: Record<string, unknown>;
    canUpdate?: boolean;
  } = {},
): SpyChannel {
  const languages = opts.languages ?? 'all';
  let failures = opts.failPublish ?? 0;
  const channel: SpyChannel = {
    name,
    platform: 'telegram',
    published: [],
    updated: [],
    retracted: [],
    deliveryIds: [],
    servesLanguage: (lang) => languages === 'all' || languages.includes(lang),
    isEnabled: () => opts.enabled ?? true,
    async publish(article, { deliveryId }) {
      channel.published.push(article);
      channel.deliveryIds.push(deliveryId);
      if (failures > 0) {
        failures -= 1;
        throw new Error(`${name} boom`);
      }
      return opts.ref;
    },
    async retract(ref) {
      channel.retracted.push(ref);
    },
  };
  if (opts.canUpdate !== false) {
    channel.update = async (article, ref) => {
      channel.updated.push({ article, ref });
    };
  }
  return channel;
}

/** Create + publish an article through the service (which queues its distribution). */
async function publishArticle(overrides: Partial<ArticleInput> = {}): Promise<Article> {
  const draft = await articleService.create({
    title: 'Markets Rally Today',
    category: CATEGORIES[2],
    language: 'en',
    author: 'Eleanor Vance',
    body: '# Markets\n\nStrong session **today**.',
    status: 'draft',
    featured: 0,
    tags: [],
    seo: {},
    ...overrides,
  });
  return articleService.publish(draft.id);
}

/** Work the outbox until nothing is due at `now` (later jobs wait for earlier ones). */
async function drain(channels: readonly PublishChannel[], now: Date = new Date()): Promise<void> {
  for (let pass = 0; pass < 20; pass += 1) {
    if ((await processDueJobs(channels, now)) === 0) return;
  }
  throw new Error('outbox did not drain');
}

const summary = (jobs: Awaited<ReturnType<typeof jobsFor>>) =>
  jobs.map((job) => `${job.channel}:${job.action}:${job.status}`);

let unregister: () => void = () => undefined;

/** A `globalThis.fetch` stand-in that answers every call with a fresh `respond()`. */
function fetchAnswering(respond: () => Response): typeof fetch {
  return Object.assign(async () => respond(), { preconnect: fetch.preconnect });
}

const WAIT_FOR_TIMEOUT_MS = 1_000;
const WAIT_FOR_INTERVAL_MS = 50;

/** Retry `assertion` until it passes or the timeout runs out (vitest's `vi.waitFor`). */
async function waitFor(assertion: () => void): Promise<void> {
  const deadline = Date.now() + WAIT_FOR_TIMEOUT_MS;
  for (;;) {
    try {
      assertion();
      return;
    } catch (err) {
      if (Date.now() >= deadline) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_FOR_INTERVAL_MS));
  }
}

beforeAll(async () => {
  testDb = await useTestDatabase();
});

beforeEach(async () => {
  await testDb.truncateAll();
});

afterEach(() => {
  unregister();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await testDb.drop();
});

describe('distribution planning', () => {
  it('queues a job per enabled channel serving the edition, in the publish transaction', async () => {
    const all = spyChannel('all');
    const enOnly = spyChannel('en-only', { languages: ['en'] });
    const esOnly = spyChannel('es-only', { languages: ['es'] });
    const disabled = spyChannel('disabled', { enabled: false });
    unregister = registerChannels([all, enOnly, esOnly, disabled]);

    const article = await publishArticle({ language: 'en' });
    expect(summary(await jobsFor(article.id))).toEqual([
      'all:publish:pending',
      'en-only:publish:pending',
    ]);
  });

  it('a draft, a re-publish of a live story and an invisible edit queue nothing', async () => {
    const ch = spyChannel('ch');
    unregister = registerChannels([ch]);

    const draft = await articleService.create({
      title: 'Quiet',
      category: CATEGORIES[0],
      language: 'en',
      author: 'Eleanor Vance',
      body: 'Body.',
      status: 'draft',
      featured: 0,
      tags: [],
      seo: {},
    });
    await articleService.update(draft.id, { deck: 'Draft edits are not news' });
    expect(await jobsFor(draft.id)).toEqual([]);

    await articleService.publish(draft.id);
    await articleService.publish(draft.id);
    await articleService.update(draft.id, { featured: 1, tags: ['markets'] });
    expect(summary(await jobsFor(draft.id))).toEqual(['ch:publish:pending']);
  });

  it('a visible edit queues an update only for channels that can update', async () => {
    const editable = spyChannel('editable');
    const fixed = spyChannel('fixed', { canUpdate: false });
    unregister = registerChannels([editable, fixed]);

    const article = await publishArticle();
    await articleService.update(article.id, { title: 'Markets Rally, Corrected' });
    expect(summary(await jobsFor(article.id))).toEqual([
      'editable:publish:pending',
      'fixed:publish:pending',
      'editable:update:pending',
    ]);
  });

  it('moving a live story to another edition retracts it there and publishes it here', async () => {
    const en = spyChannel('en', { languages: ['en'], ref: { post: 'en' } });
    const es = spyChannel('es', { languages: ['es'], ref: { post: 'es' } });
    unregister = registerChannels([en, es]);

    const article = await publishArticle({ language: 'en' });
    await drain([en, es]);
    await articleService.update(article.id, { language: 'es' });
    await drain([en, es]);

    expect(en.published.map((a) => a.language)).toEqual(['en']);
    expect(en.retracted).toEqual([{ post: 'en' }]);
    expect(es.published.map((a) => a.language)).toEqual(['es']);
    expect((await channelPostsFor(article.id)).map((p) => p.channel)).toEqual(['es']);
  });

  it('after unregistering, changes are no longer queued', async () => {
    unregister = registerChannels([spyChannel('ch')]);
    unregister();
    const article = await publishArticle();
    expect(await jobsFor(article.id)).toEqual([]);
  });
});

describe('outbox worker', () => {
  it('publishes, records the post, and completes the job', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 42 } });
    unregister = registerChannels([ch]);

    const article = await publishArticle({ title: 'Delivered' });
    await drain([ch]);

    expect(ch.published.map((a) => a.title)).toEqual(['Delivered']);
    const [job] = await jobsFor(article.id);
    expect<(number | undefined)[]>(ch.deliveryIds).toEqual([job?.id]);
    expect(summary(await jobsFor(article.id))).toEqual(['ch:publish:done']);
    expect((await channelPostsFor(article.id)).map((p) => p.ref)).toEqual([{ messageId: 42 }]);
  });

  it('updates a delivered post with the article as it is now', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 42 } });
    unregister = registerChannels([ch]);

    const article = await publishArticle();
    await drain([ch]);
    await articleService.update(article.id, { deck: 'Correction: the index rose 2%, not 3%.' });
    await drain([ch]);

    expect(ch.updated).toEqual([
      {
        article: expect.objectContaining({ deck: 'Correction: the index rose 2%, not 3%.' }),
        ref: { messageId: 42 },
      },
    ]);
  });

  it('records the post an update replaced the original with', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 1 } });
    ch.update = async () => ({ messageId: 2 });
    unregister = registerChannels([ch]);

    const article = await publishArticle();
    await drain([ch]);
    await articleService.update(article.id, { title: 'New headline' });
    await drain([ch]);

    expect((await channelPostsFor(article.id)).map((p) => p.ref)).toEqual([{ messageId: 2 }]);
  });

  it('unpublish retracts the post; a later re-publish is a fresh delivery', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 42 } });
    unregister = registerChannels([ch]);

    const article = await publishArticle();
    await drain([ch]);
    await articleService.unpublish(article.id);
    await drain([ch]);
    expect(ch.retracted).toEqual([{ messageId: 42 }]);
    expect(await channelPostsFor(article.id)).toEqual([]);

    await articleService.publish(article.id);
    await drain([ch]);
    expect(ch.published).toHaveLength(2);
    expect(new Set(ch.deliveryIds).size).toBe(2);
    expect(await channelPostsFor(article.id)).toHaveLength(1);
  });

  it('delete retracts the post after the article row is gone', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 7 } });
    unregister = registerChannels([ch]);

    const article = await publishArticle();
    await drain([ch]);
    await articleService.remove(article.id);
    await drain([ch]);

    expect(ch.retracted).toEqual([{ messageId: 7 }]);
    expect(await channelPostsFor(article.id)).toEqual([]);
  });

  it('a story unpublished before its delivery ran is never posted at all', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 1 } });
    unregister = registerChannels([ch]);

    const article = await publishArticle();
    await articleService.unpublish(article.id);
    await drain([ch]);

    expect(ch.published).toEqual([]);
    expect(ch.retracted).toEqual([]);
    expect(summary(await jobsFor(article.id))).toEqual(['ch:publish:done', 'ch:retract:done']);
  });

  it('a publish job whose post is already recorded does not post again', async () => {
    const ch = spyChannel('ch', { ref: { messageId: 1 } });
    const article = await publishArticle();
    await recordChannelPost(article.id, 'ch', { messageId: 1 });
    await enqueueJobs(getDb(), [{ articleId: article.id, channel: 'ch', action: 'publish' }]);
    await drain([ch]);

    expect(ch.published).toEqual([]);
  });

  it('retries a failing channel with backoff, without holding up the others', async () => {
    const flaky = spyChannel('flaky', { failPublish: 1, ref: { messageId: 9 } });
    const ok = spyChannel('ok');
    unregister = registerChannels([flaky, ok]);

    const article = await publishArticle();
    const now = new Date();
    await drain([flaky, ok], now);
    expect(ok.published).toHaveLength(1);
    const [failed] = (await jobsFor(article.id)).filter((job) => job.channel === 'flaky');
    expect(failed).toMatchObject({ status: 'pending', attempts: 1, lastError: 'flaky boom' });
    expect(failed?.nextAttemptAt.getTime()).toBe(now.getTime() + backoffMs(1));

    // Not due yet; then due.
    await drain([flaky, ok], new Date(now.getTime() + backoffMs(1) - 1));
    expect(flaky.published).toHaveLength(1);
    await drain([flaky, ok], new Date(now.getTime() + backoffMs(1)));
    expect(flaky.published).toHaveLength(2);
    expect(summary(await jobsFor(article.id))).toEqual(['flaky:publish:done', 'ok:publish:done']);
  });

  it('a later job for the same channel waits for an earlier one still being retried', async () => {
    const flaky = spyChannel('flaky', { failPublish: 1, ref: { messageId: 9 } });
    unregister = registerChannels([flaky]);

    const article = await publishArticle();
    const now = new Date();
    await drain([flaky], now);
    await articleService.unpublish(article.id);
    await drain([flaky], new Date(now.getTime() + 1));
    // The retraction did not overtake the publish it undoes.
    expect(flaky.retracted).toEqual([]);
    expect(summary(await jobsFor(article.id))).toEqual([
      'flaky:publish:pending',
      'flaky:retract:pending',
    ]);

    await drain([flaky], new Date(now.getTime() + backoffMs(1)));
    expect(summary(await jobsFor(article.id))).toEqual([
      'flaky:publish:done',
      'flaky:retract:done',
    ]);
    // The story was already a draft again: nothing was posted, nothing retracted.
    expect(flaky.published).toHaveLength(1);
    expect(flaky.retracted).toEqual([]);
  });

  it(`gives up after ${MAX_ATTEMPTS} attempts`, async () => {
    const broken = spyChannel('broken', { failPublish: MAX_ATTEMPTS });
    unregister = registerChannels([broken]);

    const article = await publishArticle();
    let now = new Date();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await drain([broken], now);
      now = new Date(now.getTime() + backoffMs(attempt));
    }
    expect(broken.published).toHaveLength(MAX_ATTEMPTS);
    const [job] = await jobsFor(article.id);
    expect(job).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    await drain([broken], new Date(now.getTime() + backoffMs(MAX_ATTEMPTS)));
    expect(broken.published).toHaveLength(MAX_ATTEMPTS);
  });

  it('fails a job for a channel this process does not have', async () => {
    unregister = registerChannels([spyChannel('gone')]);
    const article = await publishArticle();
    await drain([]);
    expect(summary(await jobsFor(article.id))).toEqual(['gone:publish:failed']);
  });

  it('a leased job is not handed out again until its lease expires', async () => {
    unregister = registerChannels([spyChannel('ch')]);
    await publishArticle();
    const now = new Date();
    const leaseMs = 60_000;

    expect(await claimDueJobs(now, 10, leaseMs)).toHaveLength(1);
    expect(await claimDueJobs(now, 10, leaseMs)).toHaveLength(0);
    const [again] = await claimDueJobs(new Date(now.getTime() + leaseMs), 10, leaseMs);
    expect(again?.attempts).toBe(2);
  });

  it('startOutboxWorker works the queue on its interval and stops', async () => {
    const ch = spyChannel('ch');
    unregister = registerChannels([ch]);
    await publishArticle();

    const stop = startOutboxWorker([ch], 10);
    await waitFor(() => expect(ch.published).toHaveLength(1));
    stop();
  });
});

describe('mastodon channel', () => {
  it('federates through the AP module and records the delivered Note', async () => {
    const note = { noteId: 'https://gwj.test/users/news/articles/a1/notes/5', author: 'news' };
    const deliverArticle = vi.fn<ActivityPubModule['deliverArticle']>().mockResolvedValue(note);
    const updateArticle = vi.fn<ActivityPubModule['updateArticle']>().mockResolvedValue();
    const deleteArticle = vi.fn<ActivityPubModule['deleteArticle']>().mockResolvedValue();
    const channel = mastodonChannel({
      deliverArticle,
      updateArticle,
      deleteArticle,
    } as unknown as ActivityPubModule);

    expect(channel.platform).toBe('mastodon');
    expect(channel.isEnabled()).toBe(true);
    expect(['en', 'es', 'fr'].every((lang) => channel.servesLanguage(lang as Language))).toBe(true);

    const article = makeArticle({ language: 'es' });
    const ref = await channel.publish(article, { deliveryId: 5 });
    expect(deliverArticle).toHaveBeenCalledWith(article, 5);
    expect(ref).toEqual(note);

    await channel.update?.(article, { ...note });
    expect(updateArticle).toHaveBeenCalledWith(article, note);
    await channel.retract?.({ ...note });
    expect(deleteArticle).toHaveBeenCalledWith(note);

    await channel.retract?.({ messageId: 1 });
    expect(deleteArticle).toHaveBeenCalledTimes(1);
  });
});

describe('telegram channel', () => {
  it('edits the original message with the latest complete correction or a short notice', async () => {
    const channels = telegramChannels(makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' }));
    unregister = registerChannels(channels);
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchAnswering(sentReply));
    const story = await publishArticle({
      language: 'es',
      title: 'Sube la bolsa',
      deck: 'El índice avanza.',
    });
    await drain(channels);
    await articleService.addCorrection(story.id, 'El índice subió un 3% & no un 2%.');
    await drain(channels);
    await articleService.addCorrection(story.id, 'Texto extenso. '.repeat(66));
    await drain(channels);
    const calls = sentCalls(spy);
    expect(calls.map((c) => c.method)).toEqual([
      'sendMessage',
      'editMessageText',
      'editMessageText',
    ]);
    expect(calls[1]?.body.text).toContain('Corrección — El índice subió un 3% &amp; no un 2%.');
    expect(calls[1]?.body.text).not.toContain('El índice avanza.');
    expect(calls[2]?.body.text).toContain('Corrección');
    expect(calls[2]?.body.text).not.toContain('Texto extenso');
    expect(calls[2]?.body.text).toContain('Leer la noticia completa');
  });

  it('is disabled with no token: publish is a no-op and never fetches', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: '' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const tg = telegramChannels(env)[0];
    expect(tg).toBeDefined();
    if (!tg) return;

    expect(tg.isEnabled()).toBe(false);
    expect(tg.platform).toBe('telegram');
    expect(tg.servesLanguage('en')).toBe(true);
    expect(tg.servesLanguage('es')).toBe(false);

    await tg.publish(makeArticle(), DELIVERY);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('with a token + hero image: sends sendPhoto with the right chat_id, HTML caption and en URL', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123', TELEGRAM_CHANNEL: '@GWJOfficial' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sentReply());
    const tg = telegramChannels(env)[0];
    if (!tg) throw new Error('telegram channel missing');

    await tg.publish(
      makeArticle({
        language: 'en',
        slug: 'markets-rally-today',
        title: 'Markets <Rally> & Climb',
        deck: 'Stocks surged.',
        heroImage: { url: 'https://cdn.example.test/articles/hero.jpg', alt: 'floor' },
      }),
      DELIVERY,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const call = fetchSpy.mock.calls[0];
    if (!call) throw new Error('fetch not called');
    const [url, init] = call;
    expect(String(url)).toBe('https://api.telegram.org/botBOT123/sendPhoto');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.chat_id).toBe('@GWJOfficial');
    expect(body.photo).toBe('https://cdn.example.test/articles/hero.jpg');
    expect(body.parse_mode).toBe('HTML');
    // Title is HTML-escaped and bolded; caption carries the en (no-prefix) apex URL.
    expect(body.caption).toContain('<b>Markets &lt;Rally&gt; &amp; Climb</b>');
    expect(body.caption).toContain('Stocks surged.');
    expect(body.caption).toContain(
      '<a href="https://globalworldjournal.com/article/markets-rally-today?utm_source=telegram">Read the full story</a>',
    );
  });

  it('keeps the localized link intact when the deck would overflow a photo caption', async () => {
    const tg = telegramChannels(makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' }))[0];
    if (!tg) throw new Error('telegram channel missing');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sentReply());
    await tg.publish(
      makeArticle({
        language: 'en',
        title: 'A & B',
        deck: 'Full paragraph. '.repeat(80),
        heroImage: { url: 'https://cdn.example.test/articles/hero.jpg', alt: 'floor' },
      }),
      DELIVERY,
    );
    const caption = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)).caption;
    expect(caption).toContain('<b>A &amp; B</b>');
    expect(caption).not.toContain('Full paragraph');
    expect(caption).toContain('>Read the full story</a>');
  });

  it('falls back to sendMessage when there is no hero image', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sentReply());
    const tg = telegramChannels(env)[0];
    if (!tg) throw new Error('telegram channel missing');

    await tg.publish(makeArticle({ language: 'en', heroImage: undefined }), DELIVERY);

    const call = fetchSpy.mock.calls[0];
    if (!call) throw new Error('fetch not called');
    const [url, init] = call;
    expect(String(url)).toBe('https://api.telegram.org/botBOT123/sendMessage');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.text).toContain('<b>Markets Rally</b>');
    expect(body.text).toContain(
      '<a href="https://globalworldjournal.com/article/markets-rally-today?utm_source=telegram">Read the full story</a>',
    );
    expect(body.chat_id).toBe('@GWJOfficial');
    expect(body.photo).toBeUndefined();
  });

  it('does NOT post a non-English article to the English channel (and never fetches)', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const tg = telegramChannels(env)[0];
    if (!tg) throw new Error('telegram channel missing');

    await tg.publish(makeArticle({ language: 'es', slug: 'hola-mundo' }), DELIVERY);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('publish records { chatId, messageId, kind } from a real sendPhoto reply, to edit or retract it later', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123', TELEGRAM_CHANNEL: '@GWJOfficial' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, result: { message_id: 555, chat: { id: -1001234 } } }),
        { status: 200 },
      ),
    );
    const tg = telegramChannels(env)[0];
    if (!tg) throw new Error('telegram channel missing');

    const ref = await tg.publish(
      makeArticle({
        language: 'en',
        heroImage: { url: 'https://cdn.example.test/hero.jpg', alt: '' },
      }),
      DELIVERY,
    );
    expect(ref).toEqual({ chatId: -1001234, messageId: 555, kind: 'photo' });
  });

  it('publish rejects (so the job is retried) on a reply without a message or a non-OK reply', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const tg = telegramChannels(env)[0];
    if (!tg) throw new Error('telegram channel missing');
    const article = makeArticle({ language: 'en', heroImage: undefined });

    fetchSpy.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    await expect(tg.publish(article, DELIVERY)).rejects.toThrow(/no message in the reply/);
    fetchSpy.mockResolvedValueOnce(
      new Response(
        '{"ok":false,"error_code":429,"description":"Too Many Requests: retry after 5"}',
        {
          status: 429,
        },
      ),
    );
    await expect(tg.publish(article, DELIVERY)).rejects.toThrow(/HTTP 429 Too Many Requests/);
    fetchSpy.mockRejectedValueOnce(new Error('network down'));
    await expect(tg.publish(article, DELIVERY)).rejects.toThrow(/network down/);
  });

  it('update edits the post in place: text, or photo and caption', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        fetchAnswering(() => new Response('{"ok":true,"result":{}}', { status: 200 })),
      );
    const tg = telegramChannels(env)[0];
    if (!tg?.update) throw new Error('telegram channel missing update');
    const hero = { url: 'https://cdn.example.test/new.jpg', alt: '' };

    const asText = await tg.update(makeArticle({ title: 'Fixed' }), {
      chatId: -1,
      messageId: 1,
      kind: 'text',
    });
    const asPhoto = await tg.update(makeArticle({ title: 'Fixed', heroImage: hero }), {
      chatId: -1,
      messageId: 2,
      kind: 'photo',
    });

    expect(asText).toBeUndefined();
    expect(asPhoto).toBeUndefined();
    expect(sentCalls(fetchSpy).map((call) => call.method)).toEqual([
      'editMessageText',
      'editMessageMedia',
    ]);
    const [text, media] = sentCalls(fetchSpy);
    expect(text?.body).toMatchObject({ chat_id: -1, message_id: 1, parse_mode: 'HTML' });
    expect(text?.body.text).toContain('<b>Fixed</b>');
    expect(media?.body.media).toMatchObject({ type: 'photo', media: hero.url, parse_mode: 'HTML' });
  });

  it('update replaces a photo post with a text post once the image is gone', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchAnswering(sentReply));
    const tg = telegramChannels(env)[0];
    if (!tg?.update) throw new Error('telegram channel missing update');

    // A post that may carry a photo: recorded as one, or of unknown kind (legacy).
    const fromPhoto = await tg.update(makeArticle(), { chatId: -1, messageId: 2, kind: 'photo' });
    const fromLegacy = await tg.update(makeArticle(), { chatId: -1, messageId: 3 });

    expect(sentCalls(fetchSpy).map((call) => [call.method, call.body.message_id])).toEqual([
      ['deleteMessage', 2],
      ['sendMessage', undefined],
      ['deleteMessage', 3],
      ['sendMessage', undefined],
    ]);
    expect(fromPhoto).toEqual({ chatId: -1, messageId: 1, kind: 'text' });
    expect(fromLegacy).toEqual({ chatId: -1, messageId: 1, kind: 'text' });
  });

  it('update leaves a legacy post (no recorded kind) that keeps its image as posted', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const tg = telegramChannels(env)[0];
    if (!tg?.update) throw new Error('telegram channel missing update');

    await tg.update(
      makeArticle({ heroImage: { url: 'https://cdn.example.test/hero.jpg', alt: '' } }),
      { chatId: -1, messageId: 1 },
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('treats a post already gone or already up to date as done', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const refusal = (description: string) =>
      new Response(JSON.stringify({ ok: false, error_code: 400, description }), { status: 400 });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(refusal('Bad Request: message to delete not found'))
      .mockResolvedValueOnce(
        refusal(
          'Bad Request: message is not modified: specified new message content is exactly the same',
        ),
      )
      .mockResolvedValueOnce(refusal('Bad Request: not enough rights to delete a message'));
    const tg = telegramChannels(env)[0];
    if (!tg?.retract || !tg.update) throw new Error('telegram channel incomplete');
    const ref = { chatId: -1, messageId: 1, kind: 'text' };

    await expect(tg.retract(ref)).resolves.toBeUndefined();
    await expect(tg.update(makeArticle(), ref)).resolves.toBeUndefined();
    await expect(tg.retract(ref)).rejects.toThrow(/not enough rights/);
  });

  it('retract calls deleteMessage with the exact chat_id and message_id from the ref', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"ok":true,"result":true}', { status: 200 }));
    const tg = telegramChannels(env)[0];
    if (!tg?.retract) throw new Error('telegram channel missing retract');

    await tg.retract({ chatId: -1001234, messageId: 555 });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const call = fetchSpy.mock.calls[0];
    if (!call) throw new Error('fetch not called');
    const [url, init] = call;
    expect(String(url)).toBe('https://api.telegram.org/botBOT123/deleteMessage');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.chat_id).toBe(-1001234);
    expect(body.message_id).toBe(555);
  });

  it('retract of a post too old to delete replaces it with the withdrawal notice', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const cannotDelete = new Response(
      JSON.stringify({ ok: false, description: "Bad Request: message can't be deleted" }),
      { status: 400 },
    );
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(cannotDelete)
      .mockResolvedValueOnce(new Response('{"ok":true,"result":true}', { status: 200 }));
    const tg = telegramChannels(env)[0];
    if (!tg?.retract) throw new Error('telegram channel missing retract');

    await tg.retract({ chatId: -1001234, messageId: 555, kind: 'photo' });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [url, init] = fetchSpy.mock.calls[1] ?? [];
    expect(String(url)).toBe('https://api.telegram.org/botBOT123/editMessageMedia');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.message_id).toBe(555);
    expect(body.media.media).toBe('https://globalworldjournal.com/icon-512.png');
    expect(body.media.caption).toBe('This story has been withdrawn.');
  });

  it('a withdrawn post of unknown kind that is not a photo is blanked as text, in its language', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123', TELEGRAM_CHANNEL_ES: '@gwj_ES' });
    const refuse = (description: string) =>
      new Response(JSON.stringify({ ok: false, description }), { status: 400 });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(refuse("Bad Request: message can't be deleted"))
      .mockResolvedValueOnce(refuse('Bad Request: there is no media in the message to edit'))
      .mockResolvedValueOnce(new Response('{"ok":true,"result":true}', { status: 200 }));
    const es = telegramChannels(env)[1];
    if (!es?.retract) throw new Error('spanish telegram channel missing retract');

    await es.retract({ chatId: -1009, messageId: 7 });

    const [url, init] = fetchSpy.mock.calls[2] ?? [];
    expect(String(url)).toBe('https://api.telegram.org/botBOT123/editMessageText');
    expect(JSON.parse(String((init as RequestInit).body)).text).toBe(
      'Esta noticia ha sido retirada.',
    );
  });

  it('any other delete failure is still retried, never blanked', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('{"ok":false,"description":"Too Many Requests"}', { status: 429 }),
      );
    const tg = telegramChannels(env)[0];
    if (!tg?.retract) throw new Error('telegram channel missing retract');

    await expect(tg.retract({ chatId: -1001234, messageId: 555, kind: 'photo' })).rejects.toThrow(
      'deleteMessage',
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retract is a no-op for a ref it does not recognize, and never fetches', async () => {
    const env = makeEnv({ TELEGRAM_BOT_TOKEN: 'BOT123' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const tg = telegramChannels(env)[0];
    if (!tg?.retract) throw new Error('telegram channel missing retract');

    await tg.retract({ someOtherChannelsRef: 'whatever' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('telegram channel — language routing through the outbox', () => {
  it('an en article sends only to the English channel; an es article only to the Spanish one', async () => {
    const env = makeEnv({
      TELEGRAM_BOT_TOKEN: 'BOT123',
      TELEGRAM_CHANNEL: '@GWJOfficial',
      TELEGRAM_CHANNEL_ES: '@gwj_ES',
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchAnswering(sentReply));
    // Only the Telegram channels (no Mastodon) so fetch calls map 1:1 to Telegram posts.
    const channels = telegramChannels(env);
    unregister = registerChannels(channels);

    await publishArticle({ title: 'English Story', language: 'en' });
    await publishArticle({ title: 'Spanish Story', language: 'es' });
    await drain(channels);

    // One send per edition, each to its own channel — never the other's.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const bodies = fetchSpy.mock.calls.map(([, init]) =>
      JSON.parse(String((init as RequestInit | undefined)?.body)),
    );
    const english = bodies.find((b) => (b.caption ?? b.text)?.includes('English Story'));
    const spanish = bodies.find((b) => (b.caption ?? b.text)?.includes('Spanish Story'));
    expect(english?.chat_id).toBe('@GWJOfficial');
    expect(english?.caption ?? english?.text).toContain(
      '<a href="https://globalworldjournal.com/article/english-story?utm_source=telegram">Read the full story</a>',
    );
    expect(spanish?.chat_id).toBe('@gwj_ES');
    expect(spanish?.caption ?? spanish?.text).toContain(
      '<a href="https://globalworldjournal.com/es/article/spanish-story?utm_source=telegram">Leer la noticia completa</a>',
    );
  });
});

describe('Threads delivery through the outbox', () => {
  const enabled = {
    THREADS_ENABLED: 'true',
    THREADS_USER_ID: '123',
    THREADS_ACCESS_TOKEN: 'test-grant',
  };
  const heroImage = { url: 'https://cdn.example.test/articles/lead.jpg', alt: 'A stock exchange' };
  const card = 'https://cdn.example.test/articles/social-cards/lead.jpg';
  const jpeg = Buffer.from('mock JPEG');
  function fixture(overrides: Record<string, string> = enabled, verifyProfile = false) {
    const env = makeEnv({
      THREADS_ENABLED: '',
      THREADS_USER_ID: '',
      THREADS_ACCESS_TOKEN: '',
      THREADS_ENABLED_ES: '',
      THREADS_USER_ID_ES: '',
      THREADS_ACCESS_TOKEN_ES: '',
      THREADS_ENABLED_FR: '',
      THREADS_USER_ID_FR: '',
      THREADS_ACCESS_TOKEN_FR: '',
      ...overrides,
    });
    const render = vi.fn(async () => jpeg);
    const storeImage = vi.fn(async () => ({ url: card, variants: [] }));
    const channels = threadsChannels(env, { storeImage }, render);
    // Most cases exercise the delivery sequence after identity verification.
    // The separate gate test below runs the real profile check.
    if (!verifyProfile) {
      for (const ch of channels) {
        if (ch.checkConnection && ch.isEnabled()) ch.checkConnection = async () => 'verified';
      }
    }
    return { channels, render, storeImage };
  }

  function graphMock() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        fetchAnswering(() => Response.json({ error: 'unexpected request' }, { status: 400 })),
      );
  }

  it('rejects an English Threads profile for a Spanish story before preparing a card', async () => {
    const { channels, render, storeImage } = fixture(
      {
        THREADS_ENABLED_ES: 'true',
        THREADS_USER_ID_ES: '456',
        THREADS_ACCESS_TOKEN_ES: 'es-grant',
      },
      true,
    );
    unregister = registerChannels(channels);
    const fetchSpy = graphMock().mockResolvedValueOnce(
      Response.json({ id: '456', username: 'globalworldjournal' }),
    );
    const story = await publishArticle({ heroImage, featured: 1, language: 'es' });
    await drain(channels);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('GET');
    expect((await jobsFor(story.id))[0]?.lastError).toBe(
      'Social account check failed: wrong_account',
    );
    expect(render).not.toHaveBeenCalled();
    expect(storeImage).not.toHaveBeenCalled();
    expect(await channelPostsFor(story.id)).toEqual([]);
  });

  it('checks the granted Threads identity before uploading an English article', async () => {
    const { channels, render, storeImage } = fixture(enabled, true);
    unregister = registerChannels(channels);
    const fetchSpy = graphMock().mockResolvedValueOnce(
      Response.json({ id: '123', username: 'a_different_account' }),
    );
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('GET');
    expect((await jobsFor(story.id))[0]?.lastError).toBe(
      'Social account check failed: wrong_account',
    );
    expect(render).not.toHaveBeenCalled();
    expect(storeImage).not.toHaveBeenCalled();
    expect(await channelPostsFor(story.id)).toEqual([]);
  });

  it('requires explicit opt-in and independent valid credentials for every edition', async () => {
    const fetchSpy = graphMock();
    for (const config of [
      {},
      { ...enabled, THREADS_ENABLED: 'false' },
      { ...enabled, THREADS_ENABLED: '1' },
      { ...enabled, THREADS_USER_ID: '123/extra' },
      { ...enabled, THREADS_ACCESS_TOKEN: '-' },
      { ...enabled, THREADS_ACCESS_TOKEN: 'set-out-of-band' },
      {
        ...enabled,
        THREADS_ENABLED_ES: 'true',
        THREADS_USER_ID_ES: '123',
        THREADS_ACCESS_TOKEN_ES: 'second',
      },
    ]) {
      const { channels, render } = fixture(config);
      for (const channel of channels) {
        expect(channel.isEnabled()).toBe(false);
        await channel.publish(makeArticle({ heroImage, featured: 1 }), DELIVERY);
      }
      expect(render).not.toHaveBeenCalled();
    }
    const { channels, render } = fixture({
      ...enabled,
      THREADS_ENABLED_ES: 'true',
      THREADS_ENABLED_FR: 'true',
    });
    expect(channels.filter((ch) => ch.isEnabled()).map((ch) => ch.name)).toEqual(['threads:en']);
    const [english] = channels;
    if (!english) throw new Error('missing channel');
    await english.publish(makeArticle(), DELIVERY);
    await english.publish(makeArticle({ language: 'es', heroImage, featured: 1 }), DELIVERY);
    await english.publish(makeArticle({ status: 'draft', heroImage, featured: 1 }), DELIVERY);
    await expect(
      english.publish(makeArticle({ heroImage, featured: 1 }), DELIVERY),
    ).rejects.toThrow('outbox');
    expect(render).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('queues only featured stories with photos', async () => {
    const fetchSpy = graphMock();
    const { channels, render } = fixture();
    unregister = registerChannels(channels);
    const ordinary = await publishArticle({ heroImage });
    const noPhoto = await publishArticle({ title: 'Without a photo', featured: 1 });
    await drain(channels);
    expect(await channelPostsFor(ordinary.id)).toEqual([]);
    expect(await channelPostsFor(noPhoto.id)).toEqual([]);
    expect(render).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await jobsFor(ordinary.id)).toEqual([]);
    expect(await jobsFor(noPhoto.id)).toEqual([]);
  });

  async function resumeThreads(channels: PublishChannel[], articleId: string) {
    const [job] = await jobsFor(articleId);
    if (!job) throw new Error('missing job');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(job.nextAttemptAt.getTime());
    try {
      await drain(channels, job.nextAttemptAt);
    } finally {
      clock.mockRestore();
    }
  }

  it('sends one opted-in text container without a card and flags later corrections without reposting', async () => {
    const { channels, render, storeImage } = fixture({
      ...enabled,
      SOCIAL_PUBLISHING_RULES: JSON.stringify({
        en: { threads: { tags: ['Markets'], allowText: true } },
      }),
    });
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '63' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '92' }));
    const story = await publishArticle({ tags: ['Markets'] });
    await drain(channels);
    await resumeThreads(channels, story.id);
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(params.get('media_type')).toBe('TEXT');
    expect(params.get('topic_tag')).toBe('Markets');
    expect(params.get('text')).toContain(`/article/${story.slug}?utm_source=threads`);
    expect(params.has('image_url')).toBe(false);
    expect(params.has('alt_text')).toBe(false);
    expect(storeImage).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect((await recentSocialDeliveries(true)).corrections).toEqual([]);
    await recordChannelPost(story.id, 'instagram:en', { mediaId: '99', _pendingDeliveryId: 12 });
    await recordChannelPost(story.id, 'instagram:es', { mediaId: '98' });
    const corrected = await articleService.addCorrection(story.id, 'The gain was 2%.');
    await drain(channels);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect((await recentSocialDeliveries()).corrections).toBeUndefined();
    // A corrected post is discoverable even if later news filled the delivery window.
    await enqueueJobs(
      getDb(),
      Array.from({ length: SOCIAL_DELIVERY_LIMIT * 4 + 1 }, (_, id) => ({
        articleId: String(id),
        channel: 'threads:en',
        action: 'publish' as const,
      })),
    );
    const report = await recentSocialDeliveries(true);
    expect(report.data.some((row) => row.path === `/article/${story.slug}`)).toBe(false);
    const correction = corrected.corrections?.[0];
    if (!correction) throw new Error('missing correction');
    expect(report.corrections).toEqual([
      {
        channel: 'threads',
        language: 'en',
        title: story.title,
        path: `/article/${story.slug}`,
        correction,
      },
    ]);
    await articleService.unpublish(story.id);
    expect((await recentSocialDeliveries(true)).corrections).toEqual([]);
  });

  it('waits for the configured edition window before contacting Meta and rechecks selection', async () => {
    const now = new Date(Date.now() + 1_000);
    const opens = new Date(now);
    opens.setUTCHours(now.getUTCHours() + 1, 0, 0, 0);
    const { channels } = fixture(
      {
        ...enabled,
        SOCIAL_PUBLISHING_RULES: JSON.stringify({
          en: {
            threads: { tags: ['Markets'], hoursUtc: [opens.getUTCHours(), now.getUTCHours()] },
          },
        }),
      },
      true,
    );
    unregister = registerChannels(channels);
    const fetchSpy = graphMock();
    const story = await publishArticle({ tags: ['Markets'], heroImage });
    await drain(channels, now);
    expect((await jobsFor(story.id))[0]).toMatchObject({ status: 'pending', nextAttemptAt: opens });
    await articleService.update(story.id, { tags: [] });
    await drain(channels, opens);
    expect((await jobsFor(story.id))[0]?.status).toBe('done');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('waits from the creation response and verifies the profile again on resume', async () => {
    const { channels } = fixture(enabled, true);
    unregister = registerChannels(channels);
    const story = await publishArticle({ heroImage, featured: 1 });
    const batchAt = Date.now() + 1000;
    const responseAt = batchAt + 45_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(batchAt);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '123', username: 'globalworldjournal' }))
      .mockImplementationOnce(
        fetchAnswering(() => {
          clock.mockReturnValue(responseAt);
          return Response.json({ id: '60' });
        }),
      )
      .mockResolvedValueOnce(Response.json({ id: '123', username: 'changed' }));
    await drain(channels, new Date(batchAt));
    const until = new Date(responseAt + 30_000);
    expect((await jobsFor(story.id))[0]).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastError: null,
      lockedUntil: null,
      nextAttemptAt: until,
    });
    expect((await recentSocialDeliveries()).data[0]).toMatchObject({
      status: 'pending',
      nextAttemptAt: until.toISOString(),
    });
    expect(await processDueJobs(channels, new Date(until.getTime() - 1))).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    clock.mockRestore();
    await resumeThreads(channels, story.id);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect((await jobsFor(story.id))[0]?.lastError).toContain('wrong_account');
    expect((await channelPostsFor(story.id))[0]?.ref.submitted).toBe(false);
  });

  it('records only safe numeric diagnostics and never retries an ambiguous publish', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '63' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              message: 'test-grant',
              code: 24,
              error_subcode: 2207008,
              fbtrace_id: 'secret',
            },
          },
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }));
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    await resumeThreads(channels, story.id);
    expect((await jobsFor(story.id))[0]?.lastError).toBe(
      'Threads publish: HTTP 400 code=24 error_subcode=2207008',
    );
    expect((await recentSocialDeliveries()).data[0]?.status).toBe('review');
    await resumeThreads(channels, story.id);
    expect((await jobsFor(story.id))[0]?.lastError).toContain('reconciliation');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(fetchSpy.mock.calls.at(-1)?.[1]?.method).toBe('GET');
  });

  it('ignores untrusted strings in Graph code fields and never reflects the response', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    graphMock().mockResolvedValueOnce(
      Response.json(
        {
          error: { message: 'test-grant', code: '24', error_subcode: 'https://example.test/token' },
        },
        { status: 400 },
      ),
    );
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    expect((await jobsFor(story.id))[0]?.lastError).toBe('Threads create: HTTP 400');
    const result = await recentSocialDeliveries();
    expect(result.data[0]?.status).toBe('retrying');
    expect(JSON.stringify(result)).not.toContain('HTTP');
  });

  it('starts a fresh wait for a new revision instead of publishing the old card', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '64' }))
      .mockResolvedValueOnce(Response.json({ id: '65' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '66' }));
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    const [job] = await jobsFor(story.id);
    if (!job) throw new Error('missing job');
    await articleService.update(story.id, { title: 'New title' });
    await resumeThreads(channels, story.id);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect((await channelPostsFor(story.id))[0]?.ref).toMatchObject({
      containerId: '65',
      submitted: false,
      publishAfter: job.nextAttemptAt.getTime() + 30_000,
    });
    await resumeThreads(channels, story.id);
    expect(String(fetchSpy.mock.calls.at(-1)?.[1]?.body)).toBe('creation_id=65');
  });

  it('drops an unsubmitted container if the desk removes the featured rank before retry', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock().mockResolvedValueOnce(Response.json({ id: '14' }));
    const story = await publishArticle({ heroImage, featured: 3 });
    await drain(channels);
    expect((await channelPostsFor(story.id))[0]?.ref.submitted).toBe(false);
    await articleService.update(story.id, { featured: 0 });
    await drain(channels, new Date(Date.now() + 70_000));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await channelPostsFor(story.id)).toEqual([]);
    expect((await jobsFor(story.id))[0]?.status).toBe('done');
  });

  it('posts one Spanish card with the canonical link, accessibility text and header-only auth', async () => {
    const { channels, render, storeImage } = fixture({
      ...enabled,
      THREADS_ENABLED_ES: 'true',
      THREADS_USER_ID_ES: '456',
      THREADS_ACCESS_TOKEN_ES: 'es-grant',
    });
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '75' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '92' }))
      .mockResolvedValueOnce(Response.json({ success: true, deleted_id: '92' }));
    const story = await publishArticle({
      featured: 1,
      language: 'es',
      title: 'Sube la bolsa',
      tags: ['Mercados', 'Europa'],
      deck: 'El índice avanza un 2%.',
      heroImage: { ...heroImage, alt: 'El parqué de Madrid' },
    });
    await drain(channels);
    await resumeThreads(channels, story.id);
    expect(render).toHaveBeenCalledTimes(1);
    expect(storeImage).toHaveBeenCalledWith(
      jpeg,
      'threads-card.jpg',
      'image/jpeg',
      'articles/social-cards/',
    );
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(params.get('media_type')).toBe('IMAGE');
    expect(params.get('image_url')).toBe(card);
    expect(params.get('text')).toBe(
      `Sube la bolsa\n\nEl índice avanza un 2%.\n\nhttps://${DOMAIN}/es/article/${story.slug}?utm_source=threads`,
    );
    expect(params.get('topic_tag')).toBe('Mercados');
    expect(params.get('alt_text')).toBe('Sube la bolsa — El parqué de Madrid');
    expect((await channelPostsFor(story.id))[0]?.ref).toEqual({
      accountId: '456',
      language: 'es',
      mediaId: '92',
    });
    await articleService.update(story.id, { title: 'Aumenta la subida' });
    await articleService.unpublish(story.id);
    await drain(channels);
    expect(await channelPostsFor(story.id)).toEqual([]);
    expect(summary(await jobsFor(story.id))).toEqual([
      'threads:es:publish:done',
      'threads:es:retract:done',
    ]);
    const base = 'https://graph.threads.com/v1.0/';
    expect(fetchSpy.mock.calls.map(([url, init]) => [init?.method, String(url)])).toEqual([
      ['POST', `${base}456/threads`],
      ['GET', `${base}75?fields=status`],
      ['POST', `${base}456/threads_publish`],
      ['DELETE', `${base}92`],
    ]);
    for (const [url, init] of fetchSpy.mock.calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer es-grant');
      expect(init?.redirect).toBe('error');
      expect(String(url) + String(init?.body)).not.toContain('grant');
    }
  });

  it('keeps the complete French link and whole graphemes within the post and alt limits', async () => {
    const { channels } = fixture({
      THREADS_ENABLED_FR: 'true',
      THREADS_USER_ID_FR: '777',
      THREADS_ACCESS_TOKEN_FR: 'fr-grant',
    });
    const french = channels.find((ch) => ch.isEnabled());
    if (!french) throw new Error('missing channel');
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '9' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '10' }));
    await french.publish(
      makeArticle({
        featured: 1,
        language: 'fr',
        title: `Actualités ${'🇫🇷'.repeat(65)}`,
        deck: 'une longue phrase '.repeat(50),
        heroImage: { ...heroImage, alt: 'La Bourse '.repeat(100) },
      }),
      { deliveryId: 1, checkpoint: async () => undefined },
    );
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0]?.[1]?.body));
    const text = params.get('text') ?? '';
    expect(text).toEndWith(
      `🇫🇷…\n\nhttps://${DOMAIN}/fr/article/markets-rally-today?utm_source=threads`,
    );
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(500);
    expect(Buffer.byteLength(params.get('alt_text') ?? '')).toBeLessThanOrEqual(1000);
  });

  it('resumes one container across restarts, recovering the existing post only after PUBLISHED', async () => {
    const { channels, storeImage } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '70' }))
      .mockResolvedValueOnce(Response.json({ status: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockRejectedValueOnce(new Error('timeout: test-grant'))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ status: 'PUBLISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '93' }));
    const article = await publishArticle({ heroImage, featured: 1 });
    const now = Date.now() + 1000;
    await drain(channels, new Date(now));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [job] = await jobsFor(article.id);
    expect((await channelPostsFor(article.id))[0]?.ref).toEqual({
      _pendingDeliveryId: job?.id,
      accountId: '123',
      language: 'en',
      containerId: '70',
      publishAfter: job?.nextAttemptAt.getTime(),
      revision: article.updatedAt,
      submitted: false,
    });
    const restarted = fixture();
    await resumeThreads(restarted.channels, article.id);
    expect((await jobsFor(article.id))[0]?.lastError).toContain('not ready');
    await resumeThreads(restarted.channels, article.id);
    expect((await channelPostsFor(article.id))[0]?.ref.submitted).toBe(true);
    expect((await jobsFor(article.id))[0]?.lastError).toBe(
      'Threads publish: network request failed',
    );
    await articleService.update(article.id, { featured: 0 });
    await resumeThreads(restarted.channels, article.id);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    expect((await jobsFor(article.id))[0]?.lastError).toContain('reconciliation');
    await resumeThreads(restarted.channels, article.id);
    expect(storeImage).toHaveBeenCalledTimes(1);
    expect(restarted.render).not.toHaveBeenCalled();
    expect(
      fetchSpy.mock.calls
        .filter(([url]) => String(url).endsWith('/threads_publish'))
        .map(([, init]) => String(init?.body)),
    ).toEqual(['creation_id=70', 'creation_id=70']);
    expect(summary(await jobsFor(article.id))).toEqual(['threads:en:publish:done']);
    expect((await channelPostsFor(article.id))[0]?.ref).toEqual({
      accountId: '123',
      language: 'en',
      mediaId: '93',
    });
  });

  it('withdraws an ambiguous delivery without ever submitting an unpublished container', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '71' }))
      .mockResolvedValueOnce(Response.json({ status: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ error: { message: 'test-grant' } }, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ status: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(Response.json({ status: 'PUBLISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '97' }))
      .mockResolvedValueOnce(Response.json({ success: true, deleted_id: '97' }));
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    await resumeThreads(channels, story.id);
    expect((await jobsFor(story.id))[0]?.lastError).toBe('Threads publish: HTTP 502');
    await articleService.unpublish(story.id);
    const now = Date.now() + 180_000;
    await drain(channels, new Date(now));
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect((await channelPostsFor(story.id))[0]?.ref.submitted).toBe(true);
    await drain(channels, new Date(now + 60_000));
    expect(String(fetchSpy.mock.calls.at(-1)?.[0])).toEndWith('/97');
    expect(fetchSpy.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
    expect(await channelPostsFor(story.id)).toEqual([]);
  });

  it('never submits an expired or unready container, or resumes under a different account', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const fetchSpy = graphMock()
      .mockResolvedValueOnce(Response.json({ id: '74' }))
      .mockResolvedValueOnce(Response.json({ status: 'EXPIRED' }));
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    await resumeThreads(channels, story.id);
    const other = fixture({ ...enabled, THREADS_USER_ID: '124' });
    await resumeThreads(other.channels, story.id);
    expect((await jobsFor(story.id))[0]?.lastError).toContain('reconciliation');
    await articleService.unpublish(story.id);
    await drain(channels, new Date(Date.now() + 480_000));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(await channelPostsFor(story.id)).toEqual([]);
  });

  it('fences stale workers and rejects a checkpoint after the story has been withdrawn', async () => {
    const { channels } = fixture();
    unregister = registerChannels(channels);
    const story = await publishArticle({ heroImage, featured: 1 });
    const now = Date.now() + 1000;
    const [first] = await claimDueJobs(new Date(now), 1, 1000);
    const [next] = await claimDueJobs(new Date(now + 2000), 1, 1000);
    if (!first || !next) throw new Error('missing lease');
    await expect(saveDeliveryProgress(first, { submitted: true }, story.updatedAt)).rejects.toThrow(
      'superseded',
    );
    await retryJob(first, 'old attempt', new Date(now));
    await deferJob(first, new Date(now));
    await failJob(first, 'old attempt');
    await completeJob(first);
    expect((await jobsFor(story.id))[0]).toEqual(next);
    await articleService.unpublish(story.id);
    await expect(saveDeliveryProgress(next, { submitted: true }, story.updatedAt)).rejects.toThrow(
      'changed',
    );
    expect(await channelPostsFor(story.id)).toEqual([]);
  });

  it('keeps a later publication safe from delayed withdrawals', async () => {
    const story = await publishArticle();
    const channel = 'threads:en';
    await recordChannelPost(story.id, channel, { mediaId: '21' });
    await enqueueJobs(getDb(), [{ articleId: story.id, channel, action: 'retract' }]);
    const now = Date.now() + 1000;
    const [first] = await claimDueJobs(new Date(now), 1, 1000);
    if (!first) throw new Error('missing lease');
    const post = await channelPostFor(story.id, channel, first);
    if (!post) throw new Error('missing delivery');
    const [next] = await claimDueJobs(new Date(now + 2000), 1, 1000);
    if (!next) throw new Error('missing lease');
    await removeChannelPost(story.id, channel, post.id);
    await completeJob(next);
    await recordChannelPost(story.id, channel, { mediaId: '22' });
    expect(await channelPostFor(story.id, channel, first)).toBeNull();
    await removeChannelPost(story.id, channel, post.id);
    expect((await channelPostFor(story.id, channel))?.ref.mediaId).toBe('22');
  });

  it('does not forward private card URLs to Threads or include them in queued errors', async () => {
    const { channels, storeImage } = fixture();
    const fetchSpy = graphMock();
    storeImage.mockResolvedValueOnce({ url: `${card}?access_token=test-grant`, variants: [] });
    unregister = registerChannels(channels);
    const story = await publishArticle({ heroImage, featured: 1 });
    await drain(channels);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await jobsFor(story.id))[0]?.lastError).toBe(
      'Threads could not prepare the article card',
    );
  });
});
