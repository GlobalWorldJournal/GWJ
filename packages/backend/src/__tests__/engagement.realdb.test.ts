import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import {
  ENGAGEMENT_EVENTS,
  ENGAGEMENT_SOURCES,
  EngagementReportSchema,
  type Language,
} from '@gwj/shared-types';
import { buildApp, type BuiltApp } from '../app';
import { loadEnv, resetEnvCache } from '../env';
import { getDb } from '../db/client';
import { newRecordId } from '../db/ids';
import { articles } from '../db/schema/articles';
import { users } from '../db/schema/users';
import { engagementRows, recordEngagement } from '../db/repositories/engagementRepository';
import { hashPassword } from '../services/password';
import { apiTokenService } from '../services/apiTokenService';
import { logger } from '../logger';
import { useTestDatabase, type TestDatabase } from '../test/postgres';

const origin = 'https://reader.example.test';
const report = '/api/admin/engagement';
const input = { source: 'instagram', event: 'open' } as const;
const password = randomUUID();
let database: TestDatabase;
let built: BuiltApp;

beforeAll(async () => {
  database = await useTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: database.url,
    ADMIN_USERNAME: 'publisher',
    ADMIN_PASSWORD: password,
    JWT_SECRET: randomUUID(),
    AWS_REGION: 'us-east-1',
    S3_BUCKET: 'test-bucket',
    CDN_BASE_URL: 'https://cdn.example.test',
    CORS_ORIGINS: origin,
  });
  resetEnvCache();
  built = buildApp(loadEnv());
});

beforeEach(async () => {
  await database.truncateAll();
});

afterAll(async () => {
  built.stopChannels();
  await database.drop();
});

async function story(language: Language, draft = false) {
  const id = newRecordId();
  await getDb()
    .insert(articles)
    .values({
      id,
      slug: id,
      language,
      translationGroupId: id,
      title: 'A headline',
      category: 'World',
      author: 'A writer',
      body: 'An article',
      status: draft ? 'draft' : 'published',
      publishedAt: draft ? null : new Date(),
    });
  return id;
}

function signal(id: string) {
  return request(built.app).post(`/api/articles/${id}/engagement`).set('Origin', origin);
}

async function login() {
  const username = 'publisher';
  const passwordHash = await hashPassword(password, 10);
  await getDb().insert(users).values({ id: newRecordId(), username, passwordHash, role: 'admin' });
  const result = await request(built.app)
    .post('/api/auth/login')
    .send({ username, password })
    .expect(200);
  return `Bearer ${result.body.token}`;
}

describe('daily engagement counters', () => {
  it('counts live articles across the edition without retaining article or visitor data', async () => {
    const first = await story('es');
    const second = await story('es');
    const draft = await story('es', true);
    const posted = new Date('2026-10-31T23:59:59Z');
    await Promise.all(
      Array.from({ length: 24 }, (_, i) => recordEngagement(i % 2 ? first : second, input, posted)),
    );
    await recordEngagement(draft, input, posted);
    await recordEngagement(newRecordId(), input, posted);
    await recordEngagement(first, { source: 'threads', event: 'read' }, posted);
    const today = new Date('2026-11-01T00:00:00Z');
    await recordEngagement(await story('en'), input, today);
    await recordEngagement(first, input, new Date('2026-11-02T00:00:00Z'));
    const expected = { ...input, language: 'en', date: '2026-11-01', count: 1 } as const;
    expect(await engagementRows(1, today)).toEqual([expected]);
    expect(await engagementRows(2, today)).toEqual([
      { ...input, language: 'es', date: '2026-10-31', count: 24 },
      { source: 'threads', event: 'read', language: 'es', date: '2026-10-31', count: 1 },
      expected,
    ]);
  });

  it('accepts every supported signal, hides the report from the public, agents and editors', async () => {
    const id = await story('fr');
    for (const source of ENGAGEMENT_SOURCES) {
      for (const event of ENGAGEMENT_EVENTS) {
        await signal(id).send({ source, event }).expect('Cache-Control', 'no-store').expect(204);
      }
    }
    const auth = await login();
    await request(built.app).get(report).expect(401);
    const agent = await apiTokenService.create({ name: 'reader', scopes: [] });
    await request(built.app).get(report).set('Authorization', `Bearer ${agent.token}`).expect(403);
    const res = await request(built.app)
      .get(report)
      .set('Authorization', auth)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const { data } = EngagementReportSchema.parse(res.body);
    expect(data).toHaveLength(ENGAGEMENT_EVENTS.length * ENGAGEMENT_SOURCES.length);
    expect(data.every((row) => row.count === 1 && row.language === 'fr')).toBe(true);
    for (const query of ['0', '31', '1.5', '7&days=8', '7&source=x']) {
      await request(built.app)
        .get(`${report}?days=${query}`)
        .set('Authorization', auth)
        .expect(400);
    }
    await request(built.app).get(`${report}?days=30`).set('Authorization', auth).expect(200);
    await getDb().update(users).set({ role: 'editor' }).where(eq(users.username, 'publisher'));
    await request(built.app).get(report).set('Authorization', auth).expect(403);
  });

  it('rejects untrusted data and ignores opt-outs, crawler traffic and invalid articles', async () => {
    const id = await story('en');
    const requestSpy = spyOn(logger, 'info');
    try {
      await signal(id).set('Origin', 'https://unrelated.example.test').send(input).expect(403);
      await signal(id).set('DNT', '1').send(input).expect(204);
      await signal(id).set('Sec-GPC', '1').send(input).expect(204);
      await signal(id).set('User-Agent', 'Googlebot/2.1').send(input).expect(204);
      await signal(id)
        .send({ ...input, language: 'es' })
        .expect(400);
      await signal(id)
        .send({ ...input, event: 'subscribe' })
        .expect(400);
      await signal(id)
        .send({ ...input, source: origin })
        .expect(400);
      await signal(id)
        .send({ ...input, source: 'x'.repeat(512) })
        .expect(413);
      await signal(id).type('json').send('{').expect(400);
      await signal('bad-id').send(input).expect(204);
      await signal(await story('en', true))
        .send(input)
        .expect(204);
      await signal(newRecordId()).send(input).expect(204);
      expect(await engagementRows(1)).toEqual([]);
      expect(requestSpy.mock.calls.filter(([kind]) => kind === 'request')).toHaveLength(0);
    } finally {
      requestSpy.mockRestore();
    }
  });

  it('supports credentialless cross-origin JSON and keeps the reader API usable at the limit', async () => {
    const id = await story('en');
    await request(built.app)
      .options(`/api/articles/${id}/engagement`)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect('Access-Control-Allow-Origin', origin)
      .expect(204);
    // Separate client so this check does not depend on how many signals other tests sent.
    const client = '192.0.2.25';
    const send = () => signal(id).set('X-Forwarded-For', client).send(input);
    const first = await send().expect(204);
    const remaining = Number(first.headers['ratelimit-remaining']);
    expect(remaining).toBe(119);
    for (let i = 0; i < remaining; i += 1) await send().expect(204);
    await send().expect(429);
    await request(built.app).get('/api/categories').set('X-Forwarded-For', client).expect(200);
    const counts = await engagementRows(2);
    expect(counts.reduce((total, row) => total + row.count, 0)).toBe(120);
  });
});
