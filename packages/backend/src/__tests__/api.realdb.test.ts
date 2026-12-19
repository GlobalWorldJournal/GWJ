import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import request from 'supertest';
import sharp from 'sharp';
import type { Express } from 'express';
import { CATEGORIES, SOCIAL_DELIVERY_LIMIT, SocialDeliveriesSchema } from '@gwj/shared-types';
import { loadEnv, resetEnvCache, type Env } from '../env';
import { createApp } from '../app';
import { getDb } from '../db/client';
import { newRecordId } from '../db/ids';
import { articleChannelPosts } from '../db/schema/articleChannelPosts';
import { articles } from '../db/schema/articles';
import { channelJobs } from '../db/schema/channelJobs';
import { users } from '../db/schema/users';
import { useTestDatabase, type TestDatabase } from '../test/postgres';
import type { UploadService } from '../services/uploadService';
import { hashPassword } from '../services/password';
import { apiTokenService } from '../services/apiTokenService';
import { tooSmallPngBuffer, truncatedPngBuffer, validPngBuffer } from './imageFixtures';

let testDb: TestDatabase;
let app: Express;

const ADMIN_USERNAME = 'nate';
const ADMIN_PASSWORD = 'super-secret-pw';

const fakeUploadService: UploadService = {
  async uploadImage(_buffer, filename) {
    return { url: `https://cdn.example.test/articles/${filename}`, variants: [] };
  },
  async storeImage(_buffer, filename, _contentType, keyPrefix) {
    return { url: `https://cdn.example.test/${keyPrefix}${filename}`, variants: [] };
  },
  async addRenditions() {
    return null;
  },
};

function setTestEnv(): Env {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '4000';
  process.env.DATABASE_URL = testDb.url;
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ADMIN_USERNAME = ADMIN_USERNAME;
  process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
  process.env.AWS_REGION = 'us-east-1';
  // AWS static keys are optional (ECS uses the task role); omit them here so the
  // app boots without them. Upload itself is exercised via a fake upload service.
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  process.env.S3_BUCKET = 'test-bucket';
  process.env.CDN_BASE_URL = 'https://cdn.example.test';
  process.env.CORS_ORIGINS = 'https://globalworldjournal.com';
  resetEnvCache();
  return loadEnv();
}

const validArticle = () => ({
  title: 'Breaking: Markets Rally',
  deck: 'Stocks surge on optimism',
  kicker: 'MARKETS',
  category: CATEGORIES[2],
  author: 'Nate',
  body: '# Markets Rally\n\nA strong session **today**.',
  tags: ['markets'],
});

beforeAll(async () => {
  testDb = await useTestDatabase();
  const env = setTestEnv();
  app = createApp(
    { ...env, INSTAGRAM_ACCOUNT_ID: undefined, THREADS_ENABLED: false },
    {
      uploadService: fakeUploadService,
      // Every remote image "download" serves a valid PNG from a public address.
      remoteImage: {
        fetch: async () =>
          new Response(validPngBuffer(), { status: 200, headers: { 'content-type': 'image/png' } }),
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      },
    },
  );
});

beforeEach(async () => {
  await testDb.truncateAll();
  const passwordHash = await hashPassword(ADMIN_PASSWORD, 10);
  await getDb()
    .insert(users)
    .values({ id: newRecordId(), username: ADMIN_USERNAME, passwordHash, role: 'admin' });
});

afterAll(async () => {
  await testDb.drop();
});

async function loginToken(): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('GWJ API', () => {
  it('lists only completed Instagram posts for still-public stories in the requested edition', async () => {
    const db = getDb();
    const heroImage = { url: 'https://cdn.example.test/articles/hero.webp', alt: 'The port' };
    async function story(slug: string, language: 'en' | 'es' = 'en', draft = false) {
      const id = newRecordId();
      await db.insert(articles).values({
        id,
        slug,
        language,
        translationGroupId: id,
        title: slug,
        category: 'World',
        author: 'Ana',
        body: 'News',
        heroImage,
        status: draft ? 'draft' : 'published',
        publishedAt: draft ? null : new Date(),
      });
      return id;
    }
    const channel = 'instagram:en';
    const ref = { mediaId: '12345' };
    const newest = await story('newest');
    const withdrawn = await story('withdrawn');
    await db.insert(articleChannelPosts).values([
      { articleId: await story('legacy'), channel, ref },
      { articleId: newest, channel, ref: { ...ref, accountId: '345', language: 'en' } },
      { articleId: await story('es', 'es'), channel: 'instagram:es', ref },
      { articleId: await story('draft', 'en', true), channel, ref },
      { articleId: await story('pending'), channel, ref: { ...ref, _pendingDeliveryId: 1 } },
      { articleId: await story('container'), channel, ref: { containerId: '873' } },
      { articleId: await story('invalid'), channel, ref: { mediaId: 'abc' } },
      { articleId: await story('other'), channel: 'threads:en', ref },
      { articleId: await story('moved', 'es'), channel, ref },
      { articleId: newRecordId(), channel, ref },
      { articleId: withdrawn, channel, ref },
    ]);
    await db.insert(channelJobs).values({ articleId: withdrawn, channel, action: 'retract' });
    const expected = (slug: string) => ({ slug, title: slug, category: 'World', heroImage });
    const feed = await request(app)
      .get('/api/instagram')
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(feed.body).toEqual({ data: [expected('newest'), expected('legacy')] });
    const spanish = await request(app).get('/api/instagram?language=es').expect(200);
    expect(spanish.body).toEqual({ data: [expected('es')] });
    await request(app).get('/api/instagram?language=fr').expect(200, { data: [] });
    await request(app).get('/api/instagram?language=invalid').expect(400);
  });

  it('GET /healthz returns ok', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, release: null });
  });

  it('GET /readyz confirms the database is reachable', async () => {
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, release: null });
  });

  it('tags every response with a request id, reusing a well-formed upstream one', async () => {
    const generated = await request(app).get('/api/categories');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const upstream = await request(app).get('/api/categories').set('x-request-id', 'alb-trace-123');
    expect(upstream.headers['x-request-id']).toBe('alb-trace-123');

    const hostile = await request(app)
      .get('/api/categories')
      .set('x-request-id', 'not ok {"level":"error"}');
    expect(hostile.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('login returns a token and the admin user', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({ username: ADMIN_USERNAME, role: 'admin' });
  });

  it('login with wrong password returns 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: ADMIN_USERNAME, password: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('POST /api/admin/articles without a token returns 401', async () => {
    const res = await request(app).post('/api/admin/articles').send(validArticle());
    expect(res.status).toBe(401);
  });

  it('reports missing account connections only to an authenticated administrator', async () => {
    const path = '/api/admin/social/status';
    await request(app).get(path).expect(401);
    const response = await request(app)
      .get(path)
      .set('authorization', `Bearer ${await loginToken()}`)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const inactive = { instagram: 'missing_credentials', threads: 'disabled' };
    expect(response.body).toEqual({ ...inactive, es: inactive });
  });

  it('reports only actual social receipts to administrators and keeps private data out', async () => {
    const path = '/api/admin/social/deliveries';
    const db = getDb();
    const authorization = `Bearer ${await loginToken()}`;
    await request(app).get(path).expect('Cache-Control', 'no-store').expect(401);
    const agent = await apiTokenService.create({ name: 'agent', scopes: [] });
    await request(app).get(path).set('Authorization', `Bearer ${agent.token}`).expect(403);
    const en = newRecordId();
    const es = newRecordId();
    const draft = newRecordId();
    const correction = { at: new Date().toISOString(), text: 'A date was corrected.' };
    const removed = newRecordId();
    await db.insert(articles).values(
      [en, es, draft].map((id) => ({
        id,
        translationGroupId: id,
        slug: id === en ? 'live' : id === es ? 'noticia' : 'secret-draft',
        title: id === en ? 'Live' : id === es ? 'Noticia' : 'Secret draft',
        language: id === es ? ('es' as const) : ('en' as const),
        category: 'World' as const,
        author: 'A writer',
        body: 'Private body',
        corrections: [correction],
        status: id === draft ? ('draft' as const) : ('published' as const),
        publishedAt: id === draft ? null : new Date(),
      })),
    );
    const next = new Date(Date.now() + 60_000);
    const done = { action: 'publish', status: 'done', updatedAt: new Date() } as const;
    await db.insert(channelJobs).values([
      { articleId: en, channel: 'instagram:en', ...done },
      { articleId: es, channel: 'instagram-story:es', ...done },
      { articleId: es, channel: 'threads:es', action: 'publish', nextAttemptAt: next },
      {
        articleId: es,
        channel: 'instagram:es',
        action: 'publish',
        attempts: 2,
        nextAttemptAt: next,
        lastError: 'Secret token',
      },
      {
        articleId: draft,
        channel: 'instagram:en',
        action: 'publish',
        status: 'failed',
        lastError: 'Secret draft error',
      },
      { articleId: removed, channel: 'threads:en', ...done },
      { articleId: removed, channel: 'threads:en', action: 'retract', status: 'done' },
      { articleId: en, channel: 'threads:es', ...done },
      { articleId: en, channel: 'instagram-story:en', action: 'publish', attempts: 1 },
      { articleId: en, channel: 'threads:en', ...done },
      { articleId: en, channel: 'threads:fr', ...done },
      { articleId: en, channel: 'telegram:en', ...done },
    ]);
    const ref = { mediaId: '92345678901234567', accountId: '7654321', token: 'Secret token' };
    await db.insert(articleChannelPosts).values([
      { articleId: en, channel: 'instagram:en', ref, createdAt: new Date(0) },
      { articleId: draft, channel: 'instagram:en', ref, createdAt: new Date(0) },
      {
        articleId: es,
        channel: 'instagram-story:es',
        ref: { ...ref, story: true, language: 'es' },
        createdAt: next,
      },
      {
        articleId: en,
        channel: 'instagram-story:en',
        ref: { ...ref, story: true, _pendingDeliveryId: 2, submitted: true },
      },
      { articleId: en, channel: 'threads:en', ref: { ...ref, mediaId: 'wrong' } },
    ]);
    const result = await request(app)
      .get(path)
      .set('Authorization', authorization)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const { data } = SocialDeliveriesSchema.parse(result.body);
    expect(data.map((d) => d.status)).toEqual([
      'review',
      'review',
      'skipped',
      'withdrawn',
      'review',
      'retrying',
      'pending',
      'confirmed',
      'confirmed',
    ]);
    expect(data.slice(2, 5).every((d) => d.title === null && d.path === null)).toBe(true);
    expect(data.filter((d) => d.nextAttemptAt !== null).map((d) => d.nextAttemptAt)).toEqual([
      next.toISOString(),
      next.toISOString(),
    ]);
    expect(data.filter((d) => d.confirmedAt !== null)).toEqual([
      expect.objectContaining({
        channel: 'instagram-story',
        language: 'es',
        path: '/es/article/noticia',
        title: 'Noticia',
        confirmedAt: done.updatedAt.toISOString(),
      }),
      expect.objectContaining({
        channel: 'instagram',
        language: 'en',
        path: '/article/live',
        title: 'Live',
        confirmedAt: done.updatedAt.toISOString(),
      }),
    ]);
    expect(result.body.corrections).toBeUndefined();
    const review = await request(app)
      .get(`${path}?corrections=1`)
      .set('Authorization', authorization)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(SocialDeliveriesSchema.parse(review.body).corrections).toEqual([
      { channel: 'instagram', language: 'en', path: '/article/live', title: 'Live', correction },
    ]);
    for (const sensitive of [
      en,
      es,
      draft,
      removed,
      ref.mediaId,
      ref.accountId,
      'secret',
      'private',
      'container',
      '_pendingDeliveryId',
    ]) {
      expect(result.text.toLowerCase()).not.toContain(sensitive.toLowerCase());
      expect(review.text.toLowerCase()).not.toContain(sensitive.toLowerCase());
    }
    await db.update(users).set({ role: 'editor' });
    await request(app).get(path).set('Authorization', authorization).expect(403);
  });

  it('bounds recent deliveries and rejects off-site or cross-edition paths', async () => {
    const jobs = Array.from({ length: SOCIAL_DELIVERY_LIMIT + 3 }, () => ({
      articleId: newRecordId(),
      channel: 'threads:en',
      action: 'publish' as const,
    }));
    await getDb().insert(channelJobs).values(jobs);
    const result = await request(app)
      .get('/api/admin/social/deliveries')
      .set('Authorization', `Bearer ${await loginToken()}`)
      .expect(200);
    const { data } = SocialDeliveriesSchema.parse(result.body);
    expect(data).toHaveLength(SOCIAL_DELIVERY_LIMIT);
    for (const path of [
      '//example.test',
      '/es/article/otro',
      '/article/../admin',
      'https://example.test',
    ]) {
      expect(
        SocialDeliveriesSchema.safeParse({ data: [{ ...data[0], title: 'Title', path }] }).success,
      ).toBe(false);
    }
  });

  it('renders a private JPEG for a saved draft without publishing it', async () => {
    const authorization = `Bearer ${await loginToken()}`;
    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', authorization)
      .send(validArticle())
      .expect(201);
    const { id, slug } = created.body;
    const path = `/api/admin/articles/${id}/social-card.jpg`;
    await request(app).get(path).expect(401);
    await request(app).get(path).set('authorization', authorization).expect(422);
    await request(app)
      .patch(`/api/admin/articles/${id}`)
      .set('authorization', authorization)
      .send({
        heroImage: { url: 'https://cdn.example.test/articles/hero.png', alt: 'Markets rally' },
      })
      .expect(200);
    const response = await request(app)
      .get(path)
      .set('authorization', authorization)
      .expect('Content-Type', 'image/jpeg')
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const social = `/api/admin/articles/${id}/social`;
    await request(app).get(`${social}/story.jpg`).expect(401);
    await request(app)
      .get(`${social}/story.jpg?revision=stale`)
      .set('authorization', authorization)
      .expect(409);
    await request(app).get(`${social}/slide-4.jpg`).set('authorization', authorization).expect(404);
    for (const format of ['story', 'slide-1', 'slide-2', 'slide-3']) {
      const preview = await request(app)
        .get(`${social}/${format}.jpg`)
        .set('authorization', authorization)
        .expect('Cache-Control', 'no-store')
        .expect('Content-Type', 'image/jpeg')
        .expect(200);
      expect(await sharp(preview.body).metadata()).toMatchObject({
        width: 1080,
        height: format === 'story' ? 1920 : 1350,
      });
    }
    await request(app).get(`/api/articles/${slug}`).expect(404);
    await request(app)
      .patch(`/api/admin/articles/${id}`)
      .set('authorization', authorization)
      .send({ heroImage: null })
      .expect(200);
    await request(app).get(path).set('authorization', authorization).expect(422);
  });

  it('POST /api/admin/articles with an invalid body returns 400 with details', async () => {
    const token = await loginToken();
    const res = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ title: '', category: 'Sports', author: '' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.details).toBeDefined();
  });

  it('create -> publish -> GET /api/articles/:slug returns the article', async () => {
    const token = await loginToken();

    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send(validArticle());
    expect(created.status).toBe(201);
    const { id, slug } = created.body;

    const beforePublish = await request(app).get(`/api/articles/${slug}`);
    expect(beforePublish.status).toBe(404);

    const published = await request(app)
      .post(`/api/admin/articles/${id}/publish`)
      .set('authorization', `Bearer ${token}`);
    expect(published.status).toBe(200);
    expect(published.body.status).toBe('published');

    const fetched = await request(app).get(`/api/articles/${slug}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.slug).toBe(slug);
    expect(fetched.body.title).toBe(validArticle().title);
  });

  it('draft articles are excluded from GET /api/articles', async () => {
    const token = await loginToken();

    await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'A Draft Story' });

    const publishedReq = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'A Published Story' });
    await request(app)
      .post(`/api/admin/articles/${publishedReq.body.id}/publish`)
      .set('authorization', `Bearer ${token}`);

    const publicList = await request(app).get('/api/articles');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data).toHaveLength(1);
    expect(publicList.body.data[0].title).toBe('A Published Story');

    const adminList = await request(app)
      .get('/api/admin/articles')
      .set('authorization', `Bearer ${token}`);
    expect(adminList.body.data).toHaveLength(2);
  });

  it('public listing and search never return drafts, even when ?status=draft is asked for', async () => {
    const token = await loginToken();
    await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'Secret merger draft' });

    const list = await request(app).get('/api/articles?status=draft');
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([]);
    expect(list.body.pagination.total).toBe(0);

    const search = await request(app).get('/api/search?q=merger&status=draft');
    expect(search.status).toBe(200);
    expect(search.body.data).toEqual([]);

    // The admin path still honours an explicit status.
    const admin = await request(app)
      .get('/api/admin/articles?status=draft')
      .set('authorization', `Bearer ${token}`);
    expect(admin.body.data.map((a: { title: string }) => a.title)).toEqual(['Secret merger draft']);
  });

  it('?featured=false does not filter to featured stories only', async () => {
    const token = await loginToken();
    for (const [title, featured] of [
      ['Lead story', 5],
      ['Ordinary story', 0],
    ] as const) {
      await request(app)
        .post('/api/admin/articles')
        .set('authorization', `Bearer ${token}`)
        .send({ ...validArticle(), title, featured, status: 'published' });
    }
    const all = await request(app).get('/api/articles?featured=false');
    expect(all.body.data).toHaveLength(2);
    const featuredOnly = await request(app).get('/api/articles?featured=true');
    expect(featuredOnly.body.data.map((a: { title: string }) => a.title)).toEqual(['Lead story']);
  });

  it('rate limits key on the client address behind the load balancer, not the proxy', async () => {
    // Two clients behind the same proxy hop get independent login buckets: the
    // remaining-count header for client B is untouched by client A's attempts.
    const attempt = (ip: string) =>
      request(app)
        .post('/api/auth/login')
        .set('x-forwarded-for', ip)
        .send({ username: ADMIN_USERNAME, password: 'wrong-password' });
    const firstA = await attempt('198.51.100.1');
    await attempt('198.51.100.1');
    const firstB = await attempt('198.51.100.2');
    expect(firstB.headers['ratelimit-remaining']).toBe(firstA.headers['ratelimit-remaining']);
  });

  it('the login limiter counts failed attempts only', async () => {
    const ip = '203.0.113.9';
    const login = (password: string) =>
      request(app)
        .post('/api/auth/login')
        .set('x-forwarded-for', ip)
        .send({ username: ADMIN_USERNAME, password });
    const firstFailure = await login('wrong-password');
    const remaining = Number(firstFailure.headers['ratelimit-remaining']);
    await login(ADMIN_PASSWORD).expect(200);
    await login(ADMIN_PASSWORD).expect(200);
    const nextFailure = await login('wrong-password');
    expect(Number(nextFailure.headers['ratelimit-remaining'])).toBe(remaining - 1);
  });

  it('refuses an off-allowlist browser origin without a server error', async () => {
    const res = await request(app).get('/api/categories').set('origin', 'https://evil.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();

    const allowed = await request(app)
      .get('/api/categories')
      .set('origin', 'https://globalworldjournal.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://globalworldjournal.com');
  });

  it('lets the reader site, on another origin, receive responses to no-cors requests', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it("an old slug 301-redirects to the article's current slug", async () => {
    const token = await loginToken();
    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'Original headline', status: 'published' });
    await request(app)
      .patch(`/api/admin/articles/${created.body.id}`)
      .set('authorization', `Bearer ${token}`)
      .send({ slug: 'new-url' })
      .expect(200);

    const old = await request(app).get('/api/articles/original-headline');
    expect(old.status).toBe(301);
    expect(old.headers.location).toBe('/api/articles/new-url');

    const missing = await request(app).get('/api/articles/never-existed');
    expect(missing.status).toBe(404);
  });

  it('a public article lists its published editions in other languages', async () => {
    const token = await loginToken();
    const en = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'Markets rally worldwide', status: 'published' });
    const es = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({
        ...validArticle(),
        title: 'Los mercados suben en todo el mundo',
        language: 'es',
        translationOf: en.body.id,
        status: 'published',
      });
    expect(es.status).toBe(201);

    const res = await request(app).get(`/api/articles/${en.body.slug}`);
    expect(res.body.translations).toEqual([
      { id: es.body.id, language: 'es', slug: es.body.slug, status: 'published' },
    ]);

    const clash = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'Otra', language: 'es', translationOf: en.body.id });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/already has an edition in es/);
  });

  it('refuses a delayed translation of an edited original without reserving its edition', async () => {
    const auth = { authorization: `Bearer ${await loginToken()}` };
    const create = (payload: object) =>
      request(app).post('/api/admin/articles').set(auth).send(payload);
    const en = await create({ ...validArticle(), status: 'published' }).expect(201);
    const es = {
      ...validArticle(),
      title: 'Los mercados avanzan',
      language: 'es',
      status: 'published',
      translationOfUpdatedAt: en.body.updatedAt,
    };
    await create(es).expect(400);
    const current = await request(app)
      .patch(`/api/admin/articles/${en.body.id}`)
      .set(auth)
      .send({ title: 'Markets close higher after a choppy session' })
      .expect(200);
    const stale = await create({ ...es, translationOf: en.body.id }).expect(409);
    expect(stale.body.error).toContain('original changed');
    const created = await create({
      ...es,
      translationOf: en.body.id,
      translationOfUpdatedAt: current.body.updatedAt,
    }).expect(201);
    expect(created.body.translationGroupId).toBe(en.body.translationGroupId);
    expect(created.body).not.toHaveProperty('translationOfUpdatedAt');
  });

  it('records the logged-in admin as the author of each change, and restores over HTTP', async () => {
    const token = await loginToken();
    const auth = { authorization: `Bearer ${token}` };
    const created = await request(app)
      .post('/api/admin/articles')
      .set(auth)
      .send({ ...validArticle(), title: 'Versioned story' });
    await request(app)
      .patch(`/api/admin/articles/${created.body.id}`)
      .set(auth)
      .send({ title: 'Versioned story, edited' })
      .expect(200);

    const history = await request(app)
      .get(`/api/admin/articles/${created.body.id}/revisions`)
      .set(auth);
    expect(history.status).toBe(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0]).toMatchObject({ actor: ADMIN_USERNAME, title: 'Versioned story' });

    const restored = await request(app)
      .post(`/api/admin/articles/${created.body.id}/revisions/${history.body[0].id}/restore`)
      .set(auth);
    expect(restored.status).toBe(200);
    expect(restored.body.title).toBe('Versioned story');

    const bogus = await request(app)
      .get(`/api/admin/articles/${created.body.id}/revisions/not-a-number`)
      .set(auth);
    expect(bogus.status).toBe(404);
    const anonymous = await request(app).get(`/api/admin/articles/${created.body.id}/revisions`);
    expect(anonymous.status).toBe(401);
  });

  it('public reads are briefly cacheable; admin responses never are', async () => {
    const list = await request(app).get('/api/articles');
    expect(list.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
    const missing = await request(app).get('/api/articles/no-such-story');
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');

    const admin = await request(app)
      .get('/api/admin/articles')
      .set('authorization', `Bearer ${await loginToken()}`);
    expect(admin.headers['cache-control']).toBe('no-store');
    const anonymous = await request(app).get('/api/admin/articles');
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['cache-control']).toBe('no-store');
  });

  it('POST /articles/:id/corrections appends a public correction (admin only, non-empty)', async () => {
    const token = await loginToken();
    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'Corrected story', status: 'published' });
    const path = `/api/admin/articles/${created.body.id}/corrections`;

    expect((await request(app).post(path).send({ text: 'Fixed.' })).status).toBe(401);
    const empty = await request(app)
      .post(path)
      .set('authorization', `Bearer ${token}`)
      .send({ text: ' ' });
    expect(empty.status).toBe(400);

    const ok = await request(app)
      .post(path)
      .set('authorization', `Bearer ${token}`)
      .send({ text: 'An earlier version misstated the figure.' });
    expect(ok.status).toBe(200);
    const readerView = await request(app).get(`/api/articles/${created.body.slug}`);
    expect(readerView.body.corrections).toEqual([
      { at: expect.any(String), text: 'An earlier version misstated the figure.' },
    ]);
  });

  describe('agent API tokens', () => {
    async function mintToken(scopes: string[], name = 'newsroom-agent') {
      const res = await request(app)
        .post('/api/admin/tokens')
        .set('authorization', `Bearer ${await loginToken()}`)
        .send({ name, scopes });
      expect(res.status).toBe(201);
      expect(res.body.token).toMatch(/^gwj_/);
      return res.body as { id: string; token: string };
    }

    it('an agent acts within its scopes and is recorded as agent:<name>', async () => {
      const { token } = await mintToken(['articles:write', 'articles:publish', 'media:upload']);
      const agent = { authorization: `Bearer ${token}` };

      const created = await request(app)
        .post('/api/admin/articles')
        .set(agent)
        .send({ ...validArticle(), title: 'Filed by the agent', status: 'published' });
      expect(created.status).toBe(201);
      await request(app)
        .patch(`/api/admin/articles/${created.body.id}`)
        .set(agent)
        .send({ deck: 'Tightened deck' })
        .expect(200);
      const history = await request(app)
        .get(`/api/admin/articles/${created.body.id}/revisions`)
        .set(agent);
      expect(history.body[0].actor).toBe('agent:newsroom-agent');

      // Not granted: deleting, takedowns, and managing tokens (people only).
      expect(
        (await request(app).delete(`/api/admin/articles/${created.body.id}`).set(agent)).status,
      ).toBe(403);
      expect((await request(app).get('/api/admin/takedown-requests').set(agent)).status).toBe(403);
      expect((await request(app).get('/api/admin/tokens').set(agent)).status).toBe(403);
    });

    it('publishing needs the publish scope, also when creating straight to published', async () => {
      const { token } = await mintToken(['articles:write'], 'drafts-only');
      const agent = { authorization: `Bearer ${token}` };
      const live = await request(app)
        .post('/api/admin/articles')
        .set(agent)
        .send({ ...validArticle(), status: 'published' });
      expect(live.status).toBe(403);
      const draft = await request(app).post('/api/admin/articles').set(agent).send(validArticle());
      expect(draft.status).toBe(201);
      const publish = await request(app)
        .post(`/api/admin/articles/${draft.body.id}/publish`)
        .set(agent);
      expect(publish.status).toBe(403);
    });

    it('a revoked or unknown token is refused; tokens are listed without their secret', async () => {
      const { id, token } = await mintToken(['articles:write']);
      const admin = { authorization: `Bearer ${await loginToken()}` };
      const listed = await request(app).get('/api/admin/tokens').set(admin);
      expect(listed.body).toEqual([
        expect.objectContaining({ id, name: 'newsroom-agent', revokedAt: null }),
      ]);
      expect(JSON.stringify(listed.body)).not.toContain(token);

      await request(app).post(`/api/admin/tokens/${id}/revoke`).set(admin).expect(200);
      const refused = await request(app)
        .get('/api/admin/articles')
        .set('authorization', `Bearer ${token}`);
      expect(refused.status).toBe(401);
      const forged = await request(app)
        .get('/api/admin/articles')
        .set('authorization', 'Bearer gwj_forged');
      expect(forged.status).toBe(401);
    });
  });

  it('login fails the same way for an unknown user as for a wrong password', async () => {
    const unknown = await request(app)
      .post('/api/auth/login')
      .set('x-forwarded-for', '198.51.100.77')
      .send({ username: 'nobody', password: 'whatever' });
    const wrong = await request(app)
      .post('/api/auth/login')
      .set('x-forwarded-for', '198.51.100.78')
      .send({ username: ADMIN_USERNAME, password: 'whatever' });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('GET /api/categories returns the 7 fixed categories', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(CATEGORIES.length);
    expect(res.body.map((c: { name: string }) => c.name)).toEqual([...CATEGORIES]);
  });

  it('admin can fetch a DRAFT by id and by slug; public route still hides it', async () => {
    const token = await loginToken();

    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: 'A Hidden Draft' });
    expect(created.status).toBe(201);
    const { id, slug } = created.body;
    expect(created.body.status).toBe('draft');

    const byId = await request(app)
      .get(`/api/admin/articles/${id}`)
      .set('authorization', `Bearer ${token}`);
    expect(byId.status).toBe(200);
    expect(byId.body.id).toBe(id);
    expect(byId.body.status).toBe('draft');

    const bySlug = await request(app)
      .get(`/api/admin/articles/by-slug/${slug}`)
      .set('authorization', `Bearer ${token}`);
    expect(bySlug.status).toBe(200);
    expect(bySlug.body.slug).toBe(slug);
    expect(bySlug.body.status).toBe('draft');

    // The public route remains published-only.
    const publicGet = await request(app).get(`/api/articles/${slug}`);
    expect(publicGet.status).toBe(404);
  });

  it('admin single-get returns 404 for a missing id/slug', async () => {
    const token = await loginToken();

    const missingId = await request(app)
      .get('/api/admin/articles/64b7f0f0f0f0f0f0f0f0f0f0')
      .set('authorization', `Bearer ${token}`);
    expect(missingId.status).toBe(404);

    const missingSlug = await request(app)
      .get('/api/admin/articles/by-slug/does-not-exist')
      .set('authorization', `Bearer ${token}`);
    expect(missingSlug.status).toBe(404);
  });

  it('admin single-get requires a token (401 without one)', async () => {
    const created = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${await loginToken()}`)
      .send({ ...validArticle(), title: 'Token Guard Check' });
    const { id, slug } = created.body;

    const byId = await request(app).get(`/api/admin/articles/${id}`);
    expect(byId.status).toBe(401);

    const bySlug = await request(app).get(`/api/admin/articles/by-slug/${slug}`);
    expect(bySlug.status).toBe(401);
  });

  describe('POST /api/admin/upload (image validation)', () => {
    it('accepts a complete, large-enough image and returns 201 with a url', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload')
        .set('authorization', `Bearer ${token}`)
        .attach('file', validPngBuffer(800, 700), {
          filename: 'hero.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(201);
      expect(typeof res.body.url).toBe('string');
      expect(res.body.url).toMatch(/^https:\/\/cdn\.example\.test\/articles\//);
    });

    it('rejects a truncated/corrupt image with 422 and an actionable reason', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload')
        .set('authorization', `Bearer ${token}`)
        .attach('file', truncatedPngBuffer(800, 700), {
          filename: 'broken.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/Rejected image upload/i);
      expect(res.body.details).toMatchObject({ reason: 'truncated' });
    });

    it('rejects a non-image (HTML) payload with 422', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload')
        .set('authorization', `Bearer ${token}`)
        .attach('file', Buffer.from('<!doctype html><html></html>'), {
          filename: 'page.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(422);
      expect(res.body.details).toMatchObject({ reason: 'unknown-format' });
    });

    it('rejects an image below the minimum dimension with 422', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload')
        .set('authorization', `Bearer ${token}`)
        .attach('file', tooSmallPngBuffer(), { filename: 'tiny.png', contentType: 'image/png' });
      expect(res.status).toBe(422);
      expect(res.body.details).toMatchObject({ reason: 'too-small' });
    });

    it('POST /upload/from-url copies a remote image onto the CDN', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload/from-url')
        .set('authorization', `Bearer ${token}`)
        .send({ url: 'https://images.example.com/news/rig.png' });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ url: 'https://cdn.example.test/articles/rig.png', variants: [] });
    });

    it('POST /upload/from-url requires a token and a valid url', async () => {
      const anonymous = await request(app)
        .post('/api/admin/upload/from-url')
        .send({ url: 'https://images.example.com/rig.png' });
      expect(anonymous.status).toBe(401);

      const invalid = await request(app)
        .post('/api/admin/upload/from-url')
        .set('authorization', `Bearer ${await loginToken()}`)
        .send({ url: 'not a url' });
      expect(invalid.status).toBe(400);
    });

    it('rejects an upload with no file (400)', async () => {
      const token = await loginToken();
      const res = await request(app)
        .post('/api/admin/upload')
        .set('authorization', `Bearer ${token}`);
      expect(res.status).toBe(400);
    });
  });
});

describe('Most Popular API', () => {
  async function publish(title: string): Promise<{ id: string; slug: string }> {
    const token = await loginToken();
    const res = await request(app)
      .post('/api/admin/articles')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title, status: 'published' });
    expect(res.status).toBe(201);
    return res.body;
  }

  it('counts beacon views and ranks the edition by them (no internal fields)', async () => {
    const first = await publish('First Story');
    const second = await publish('Second Story');
    for (const id of [second.id, second.id, first.id]) {
      const res = await request(app).post(`/api/articles/${id}/view`);
      expect(res.status).toBe(204);
    }

    const res = await request(app).get('/api/articles/popular?language=en&days=1&limit=5');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('public');
    expect(res.body.data.map((a: { title: string }) => a.title)).toEqual([
      'Second Story',
      'First Story',
    ]);
  });

  it('"popular" is not taken for an article slug, and bad windows are refused', async () => {
    expect((await request(app).get('/api/articles/popular')).status).toBe(200);
    expect((await request(app).get('/api/articles/popular?days=0')).status).toBe(400);
    expect((await request(app).get('/api/articles/popular?limit=500')).status).toBe(400);
  });

  it('a view of something that is not a published article is accepted and ignored', async () => {
    expect((await request(app).post('/api/articles/nope/view')).status).toBe(204);
    const res = await request(app).get('/api/articles/popular');
    expect(res.body.data).toEqual([]);
  });
});

describe('Newsroom users and roles', () => {
  const EDITOR = { username: 'ana.editor', password: 'a-long-editor-pass', role: 'editor' };

  async function login(username: string, password: string): Promise<request.Response> {
    return request(app).post('/api/auth/login').send({ username, password });
  }

  async function createEditor(adminToken: string): Promise<{ id: string; token: string }> {
    const created = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(EDITOR);
    expect(created.status).toBe(201);
    const session = await login(EDITOR.username, EDITOR.password);
    expect(session.body.user).toEqual({ username: EDITOR.username, role: 'editor' });
    return { id: created.body.id, token: session.body.token };
  }

  it('an editor writes and publishes, but cannot delete or run the newsroom', async () => {
    const admin = await loginToken();
    const editor = await createEditor(admin);
    const auth = { Authorization: `Bearer ${editor.token}` };

    const article = await request(app)
      .post('/api/admin/articles')
      .set(auth)
      .send({ ...validArticle(), status: 'published' });
    expect(article.status).toBe(201);
    expect(
      (await request(app).delete(`/api/admin/articles/${article.body.id}`).set(auth)).status,
    ).toBe(403);
    expect((await request(app).get('/api/admin/tokens').set(auth)).status).toBe(403);
    expect((await request(app).get('/api/admin/users').set(auth)).status).toBe(403);
    // Advertising and the Mention grant are the business side, not the newsroom's.
    expect((await request(app).get('/api/admin/ad-campaigns').set(auth)).status).toBe(403);
    expect((await request(app).get('/api/admin/mention/connect').set(auth)).status).toBe(403);
    expect((await request(app).get('/api/admin/takedown-requests').set(auth)).status).toBe(200);
  });

  it('deactivating an account cuts off its current session at once, and its sign-in', async () => {
    const admin = await loginToken();
    const editor = await createEditor(admin);
    const off = await request(app)
      .patch(`/api/admin/users/${editor.id}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ disabled: true });
    expect(off.status).toBe(200);
    expect(off.body.disabledAt).not.toBeNull();

    const stale = await request(app)
      .get('/api/admin/articles')
      .set('Authorization', `Bearer ${editor.token}`);
    expect(stale.status).toBe(401);
    expect((await login(EDITOR.username, EDITOR.password)).status).toBe(401);
  });

  it('the newsroom always keeps an active admin; nobody removes their own admin access', async () => {
    const admin = await loginToken();
    const auth = { Authorization: `Bearer ${admin}` };
    const users = await request(app).get('/api/admin/users').set(auth);
    const self = users.body.find((u: { username: string }) => u.username === ADMIN_USERNAME);

    const demoteSelf = await request(app)
      .patch(`/api/admin/users/${self.id}`)
      .set(auth)
      .send({ role: 'editor' });
    expect(demoteSelf.status).toBe(400);

    const editor = await createEditor(admin);
    const promoted = await request(app)
      .patch(`/api/admin/users/${editor.id}`)
      .set(auth)
      .send({ role: 'admin' });
    expect(promoted.body.role).toBe('admin');
    // With a second admin, the first may now be demoted (by the other).
    const second = (await login(EDITOR.username, EDITOR.password)).body.token;
    const demoted = await request(app)
      .patch(`/api/admin/users/${self.id}`)
      .set('Authorization', `Bearer ${second}`)
      .send({ role: 'editor' });
    expect(demoted.status).toBe(200);
  });

  it('usernames are unique and passwords long', async () => {
    const admin = await loginToken();
    const auth = { Authorization: `Bearer ${admin}` };
    await createEditor(admin);
    expect((await request(app).post('/api/admin/users').set(auth).send(EDITOR)).status).toBe(409);
    const short = await request(app)
      .post('/api/admin/users')
      .set(auth)
      .send({ ...EDITOR, username: 'other', password: 'short' });
    expect(short.status).toBe(400);
  });

  it('a person changes their own password; a wrong current password keeps the session', async () => {
    const admin = await loginToken();
    const auth = { Authorization: `Bearer ${admin}` };
    const wrong = await request(app)
      .post('/api/admin/account/password')
      .set(auth)
      .send({ currentPassword: 'not-it', newPassword: 'a-brand-new-password' });
    expect(wrong.status).toBe(400);

    const changed = await request(app)
      .post('/api/admin/account/password')
      .set(auth)
      .send({ currentPassword: ADMIN_PASSWORD, newPassword: 'a-brand-new-password' });
    expect(changed.status).toBe(204);
    expect((await login(ADMIN_USERNAME, ADMIN_PASSWORD)).status).toBe(401);
    expect((await login(ADMIN_USERNAME, 'a-brand-new-password')).status).toBe(200);
  });
});

it('lists dated public corrections in the selected edition and excludes drafts and private fields', async () => {
  const token = await loginToken();
  for (const [language, status] of [
    ['es', 'published'],
    ['es', 'draft'],
    ['en', 'published'],
  ] as const) {
    const story = await request(app)
      .post('/api/admin/articles')
      .set('authorization', `Bearer ${token}`)
      .send({ ...validArticle(), title: `Vote ${language} ${status}`, language, status });
    expect(story.status).toBe(201);
    await request(app)
      .post(`/api/admin/articles/${story.body.id}/corrections`)
      .set('authorization', `Bearer ${token}`)
      .send({ text: 'Ayer.' })
      .expect(200);
  }
  const feed = await request(app).get('/api/corrections?language=es').expect(200);
  expect(feed.body.data).toEqual([
    {
      slug: 'vote-es-published',
      title: 'Vote es published',
      text: 'Ayer.',
      at: expect.any(String),
    },
  ]);
  await request(app).get('/api/corrections?language=de').expect(400);
});
