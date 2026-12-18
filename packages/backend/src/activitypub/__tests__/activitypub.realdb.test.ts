import { generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import request from 'supertest';
import type { Express } from 'express';
import {
  CATEGORIES,
  SUPPORTED_LANGUAGES,
  WRITERS,
  type Article,
  type ArticleInput,
} from '@gwj/shared-types';
import { loadEnv, resetEnvCache, type Env } from '../../env';
import { buildApp, type BuiltApp } from '../../app';
import { and, count, eq, type SQL } from 'drizzle-orm';
import { getDb } from '../../db/client';
import { articles } from '../../db/schema/articles';
import { followers } from '../../db/schema/followers';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';
import { articleService } from '../../services/articleService';
import { processDueJobs } from '../../channels/outbox';
import { signRequest, computeDigest } from '../httpSignature';
import { clearRemoteActorCache } from '../remoteActor';
import type { ActorKeyPair } from '../keyService';

let testDb: TestDatabase;
let built: BuiltApp;
let app: Express;

const DOMAIN = 'globalworldjournal.com';
const ORIGIN = `https://${DOMAIN}`;
const CDN_BASE = 'https://cdn.example.test';

// Local actors exercised by the tests.
const NEWS = 'news'; // en edition (Service)
const NOTICIAS = 'noticias'; // es edition (Service)
const WRITER_USERNAME = 'eleanorvance'; // writer actor (Person)
const WRITER_NAME = 'Eleanor Vance';
const ES_WRITER = 'inesvalcarcel';
const newsId = `${ORIGIN}/users/${NEWS}`;
const noticiasId = `${ORIGIN}/users/${NOTICIAS}`;
const writerId = `${ORIGIN}/users/${WRITER_USERNAME}`;

/** A fresh RSA-2048 keypair for a local actor (injected to skip DB generation). */
function localKeyPair(): ActorKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

const keyPairs: Record<string, ActorKeyPair> = {
  [NEWS]: localKeyPair(),
  [NOTICIAS]: localKeyPair(),
  [WRITER_USERNAME]: localKeyPair(),
  [ES_WRITER]: localKeyPair(),
};

// A "remote follower" actor (mastodon-like) that signs its Follow.
const REMOTE_ACTOR_ID = 'https://remote.example/users/alice';
const REMOTE_INBOX = 'https://remote.example/users/alice/inbox';
const REMOTE_SHARED_INBOX = 'https://remote.example/inbox';
const REMOTE_KEY_ID = `${REMOTE_ACTOR_ID}#main-key`;
// A remote account deleted at its origin: its actor document answers 410 Gone.
const GONE_ACTOR_ID = 'https://remote.example/users/gone';
const GONE_INBOX = 'https://remote.example/users/gone/inbox';
const remoteKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

/** Captured outbound POSTs (Accept / Create / Announce) for assertions. */
let outboundPosts: { url: string; init: RequestInit }[] = [];

/** A fake fetch: serves the remote actor document; records POSTs. */
const fakeFetch: typeof fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method === 'GET' && url === REMOTE_ACTOR_ID) {
    const actor = {
      id: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      endpoints: { sharedInbox: REMOTE_SHARED_INBOX },
      publicKey: { id: REMOTE_KEY_ID, owner: REMOTE_ACTOR_ID, publicKeyPem: remoteKeys.publicKey },
    };
    return new Response(JSON.stringify(actor), {
      status: 200,
      headers: { 'content-type': 'application/activity+json' },
    });
  }
  if (method === 'GET' && url === GONE_ACTOR_ID) {
    return new Response('gone', { status: 410 });
  }
  if (method === 'POST') {
    outboundPosts.push({ url, init: init ?? {} });
    return new Response('', { status: 202 });
  }
  return new Response('not found', { status: 404 });
}) as typeof fetch;

/** Fake DNS resolver: every host resolves to a public IP so the SSRF guard passes. */
const fakeDns = async () => [{ address: '93.184.216.34', family: 4 }];

function setTestEnv(): Env {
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
  process.env.CDN_BASE_URL = CDN_BASE;
  process.env.CORS_ORIGINS = 'https://globalworldjournal.com';
  process.env.FEDIVERSE_DOMAIN = DOMAIN;
  delete process.env.FEDIVERSE_EDITION_USERNAMES;
  resetEnvCache();
  return loadEnv();
}

/** Work the distribution outbox until nothing is due (the publish → federation step). */
async function drainOutbox(): Promise<void> {
  // Later jobs for an article wait for earlier ones: keep passing until idle.
  let ran: number;
  do {
    ran = await processDueJobs(built.channels);
  } while (ran > 0);
}

async function seedPublished(overrides: Partial<ArticleInput> = {}): Promise<Article> {
  const draft = await articleService.create({
    title: 'Markets Rally Today',
    category: CATEGORIES[2],
    language: 'en',
    author: WRITER_NAME,
    body: '# Markets\n\nA strong session **today** across the board.',
    status: 'draft',
    featured: 0,
    tags: [],
    seo: {},
    deck: 'The deck summary line.',
    heroImage: { url: `${CDN_BASE}/articles/hero.jpg`, alt: 'Trading floor' },
    ...overrides,
  });
  const article = await articleService.publish(draft.id);
  await drainOutbox();
  return article;
}

/** Count follower rows matching an optional local actor / remote actor. */
async function countFollowers(
  filter: { actorUsername?: string; actorId?: string } = {},
): Promise<number> {
  const conditions: SQL[] = [];
  if (filter.actorUsername !== undefined)
    conditions.push(eq(followers.actorUsername, filter.actorUsername));
  if (filter.actorId !== undefined) conditions.push(eq(followers.actorId, filter.actorId));
  const [row] = await getDb()
    .select({ n: count() })
    .from(followers)
    .where(and(...conditions));
  return row?.n ?? 0;
}

/** Insert one follower row directly (fixture). */
async function insertFollower(row: {
  actorUsername: string;
  actorId: string;
  inbox: string;
  followedAt: Date;
}): Promise<void> {
  await getDb().insert(followers).values(row);
}

beforeAll(async () => {
  testDb = await useTestDatabase();
  const env = setTestEnv();
  built = buildApp(env, {
    activityPub: { keyPairs, fetchOptions: { fetch: fakeFetch, resolveDns: fakeDns } },
  });
  app = built.app;
});

beforeEach(async () => {
  await testDb.truncateAll();
  outboundPosts = [];
  clearRemoteActorCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  built.stopChannels();
  await testDb.drop();
});

describe('ActivityPub WebFinger (multi-actor)', () => {
  it('resolves an EDITION handle (noticias) to its actor id', async () => {
    const res = await request(app).get(
      `/.well-known/webfinger?resource=acct:${NOTICIAS}@${DOMAIN}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.subject).toBe(`acct:${NOTICIAS}@${DOMAIN}`);
    const self = res.body.links.find((l: { rel: string }) => l.rel === 'self');
    expect(self.type).toBe('application/activity+json');
    expect(self.href).toBe(noticiasId);
  });

  it('resolves a WRITER handle (eleanorvance) to its actor id', async () => {
    const res = await request(app).get(
      `/.well-known/webfinger?resource=acct:${WRITER_USERNAME}@${DOMAIN}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.subject).toBe(`acct:${WRITER_USERNAME}@${DOMAIN}`);
    const self = res.body.links.find((l: { rel: string }) => l.rel === 'self');
    expect(self.href).toBe(writerId);
  });

  it('404s an unknown handle and a wrong domain', async () => {
    const unknown = await request(app).get(`/.well-known/webfinger?resource=acct:nobody@${DOMAIN}`);
    expect(unknown.status).toBe(404);
    const wrongDomain = await request(app).get(
      `/.well-known/webfinger?resource=acct:${NEWS}@other.example`,
    );
    expect(wrongDomain.status).toBe(404);
  });
});

describe('ActivityPub NodeInfo (multi-actor)', () => {
  it('discovery links to the 2.1 document', async () => {
    const res = await request(app).get('/.well-known/nodeinfo');
    expect(res.status).toBe(200);
    expect(res.body.links[0].href).toBe(`${ORIGIN}/nodeinfo/2.1`);
  });

  it('2.1 reports gwj, each edition and writer exactly once, and the published count', async () => {
    await seedPublished({ title: 'Story One' });
    await seedPublished({ title: 'Story Two' });
    const res = await request(app).get('/nodeinfo/2.1');
    expect(res.status).toBe(200);
    expect(res.body.software.name).toBe('gwj');
    expect(res.body.openRegistrations).toBe(false);
    expect(res.body.usage.users.total).toBe(SUPPORTED_LANGUAGES.length + WRITERS.length);
    expect(res.body.usage.localPosts).toBe(2);
  });
});

describe('ActivityPub Actor — edition vs writer', () => {
  it('edition (news) is a Service with site url and apex ids', async () => {
    const res = await request(app).get(`/users/${NEWS}`).set('accept', 'application/activity+json');
    expect(res.status).toBe(200);
    expect(res.body['@context']).toContain('https://w3id.org/security/v1');
    expect(res.body.id).toBe(newsId);
    expect(res.body.type).toBe('Service');
    expect(res.body.preferredUsername).toBe(NEWS);
    expect(res.body.name).toBe('The Global World Journal');
    expect(res.body.icon).toEqual({
      type: 'Image',
      mediaType: 'image/png',
      url: `${ORIGIN}/brand/avatar.png`,
    });
    expect(res.body.image).toEqual({
      type: 'Image',
      mediaType: 'image/png',
      url: `${ORIGIN}/brand/banner.png`,
    });
    expect(res.body.url).toBe(ORIGIN);
    expect(res.body.inbox).toBe(`${newsId}/inbox`);
    expect(res.body.endpoints.sharedInbox).toBe(`${ORIGIN}/inbox`);
    expect(res.body.publicKey.id).toBe(`${newsId}#main-key`);
    expect(res.body.publicKey.publicKeyPem).toContain('BEGIN PUBLIC KEY');
  });

  it('es edition (noticias) has a localized Spanish summary', async () => {
    const res = await request(app)
      .get(`/users/${NOTICIAS}`)
      .set('accept', 'application/activity+json');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('Service');
    expect(res.body.summary).toContain('español');
  });

  it('writer (eleanorvance) is a Person whose icon points at the CDN avatar', async () => {
    const res = await request(app)
      .get(`/users/${WRITER_USERNAME}`)
      .set('accept', 'application/activity+json');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('Person');
    expect(res.body.name).toBe(WRITER_NAME);
    expect(res.body.preferredUsername).toBe(WRITER_USERNAME);
    // url uses the HYPHENATED web author slug.
    expect(res.body.url).toBe(`${ORIGIN}/author/eleanor-vance`);
    // icon is the pre-generated CDN avatar keyed by fediUsername.
    expect(res.body.icon.url).toBe(`${CDN_BASE}/writers/${WRITER_USERNAME}.png`);
    expect(res.body.icon.mediaType).toBe('image/png');
    expect(res.body.image.url).toBe(`${ORIGIN}/brand/banner.png`);
    expect(res.body.image.mediaType).toBe('image/png');
    expect(res.body.summary).toContain('Markets');
    expect(res.body.publicKey.id).toBe(`${writerId}#main-key`);
  });

  it('uses a separate Spanish profile and the brand icon for a writer without a portrait', async () => {
    const actor = await request(app)
      .get(`/users/${ES_WRITER}`)
      .set('accept', ACTIVITY_JSON())
      .expect(200);
    expect(actor.body.name).toBe('Inés Valcárcel');
    expect(actor.body.url).toBe(`${ORIGIN}/es/author/ines-valcarcel`);
    expect(actor.body.icon.url).toBe(`${ORIGIN}/brand/avatar.png`);
    expect(actor.body.publicKey.id).toBe(`${ORIGIN}/users/${ES_WRITER}#main-key`);
  });

  it('redirects a browser to the actor public page (writer → author page)', async () => {
    const res = await request(app).get(`/users/${WRITER_USERNAME}`).set('accept', 'text/html');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${ORIGIN}/author/eleanor-vance`);
  });

  it('404s an unknown username', async () => {
    const res = await request(app).get('/users/nobody').set('accept', 'application/activity+json');
    expect(res.status).toBe(404);
  });
});

describe('ActivityPub Outbox — filtered by language / author', () => {
  it('edition outbox filters by language', async () => {
    await seedPublished({ title: 'English Story', language: 'en', author: WRITER_NAME });
    await seedPublished({ title: 'Spanish Story', language: 'es', author: WRITER_NAME });

    const enHead = await request(app).get(`/users/${NEWS}/outbox`).set('accept', ACTIVITY_JSON());
    expect(enHead.body.totalItems).toBe(1);
    const enPage = await request(app)
      .get(`/users/${NEWS}/outbox?page=1`)
      .set('accept', ACTIVITY_JSON());
    expect(enPage.body.orderedItems[0].object.content).toContain('<strong>English Story</strong>');
    expect(enPage.body.orderedItems[0].actor).toBe(newsId);

    const esHead = await request(app)
      .get(`/users/${NOTICIAS}/outbox`)
      .set('accept', ACTIVITY_JSON());
    expect(esHead.body.totalItems).toBe(1);
    const esPage = await request(app)
      .get(`/users/${NOTICIAS}/outbox?page=1`)
      .set('accept', ACTIVITY_JSON());
    expect(esPage.body.orderedItems[0].object.content).toContain('<strong>Spanish Story</strong>');
  });

  it('keeps archive and new writer outboxes separate despite a shared public byline', async () => {
    const old = await seedPublished({ title: 'Archivo', language: 'en', author: WRITER_NAME });
    // A row that already federated under the international identity.
    await getDb().update(articles).set({ language: 'es' }).where(eq(articles.id, old.id));
    await seedPublished({ title: 'Nuevo informe', language: 'es', author: WRITER_NAME });
    for (const [user, title] of [
      [WRITER_USERNAME, 'Archivo'],
      [ES_WRITER, 'Nuevo informe'],
    ] as const) {
      const path = `/users/${user}/outbox`;
      const head = await request(app).get(path).set('accept', ACTIVITY_JSON()).expect(200);
      expect(head.body.totalItems).toBe(1);
      const page = await request(app)
        .get(path + '?page=1')
        .set('accept', ACTIVITY_JSON())
        .expect(200);
      expect(page.body.orderedItems).toHaveLength(1);
      const note = page.body.orderedItems[0].object;
      expect(note.content).toContain(`<strong>${title}</strong>`);
      expect(note.attributedTo).toBe(`${ORIGIN}/users/${user}`);
    }
  });

  it('writer outbox filters by author and attributes the Note to the writer', async () => {
    await seedPublished({ title: 'By Eleanor', author: WRITER_NAME });
    await seedPublished({ title: 'By Someone Else', author: 'Marcus Lin', category: 'Tech' });

    const head = await request(app)
      .get(`/users/${WRITER_USERNAME}/outbox`)
      .set('accept', ACTIVITY_JSON());
    expect(head.body.totalItems).toBe(1);
    const page = await request(app)
      .get(`/users/${WRITER_USERNAME}/outbox?page=1`)
      .set('accept', ACTIVITY_JSON());
    expect(page.body.orderedItems).toHaveLength(1);
    const create = page.body.orderedItems[0];
    expect(create.actor).toBe(writerId);
    expect(create.object.attributedTo).toBe(writerId);
    expect(create.object.content).toContain('<strong>By Eleanor</strong>');
    expect(create.object.url).toMatch(new RegExp(`^${ORIGIN}/article/`));
    expect(create.object.attachment[0].url).toBe(`${CDN_BASE}/articles/hero.jpg`);
  });
});

/** The Accept header value used for AS2 GET requests. */
function ACTIVITY_JSON(): string {
  return 'application/activity+json';
}

/** Build a signed inbox POST request for the given activity body + target path. */
function signedInbox(body: string, target: string, keyId: string = REMOTE_KEY_ID) {
  const signed = signRequest({
    privateKeyPem: remoteKeys.privateKey,
    keyId,
    method: 'POST',
    url: `${ORIGIN}${target}`,
    body,
    headers: { 'content-type': 'application/activity+json' },
  });
  return {
    Date: signed.Date,
    Digest: computeDigest(body),
    Signature: signed.Signature,
  };
}

/** Send a signed inbox POST through supertest. */
function postInbox(target: string, body: string, keyId: string = REMOTE_KEY_ID) {
  const h = signedInbox(body, target, keyId);
  return request(app)
    .post(target)
    .set('content-type', 'application/activity+json')
    .set('host', DOMAIN)
    .set('date', h.Date)
    .set('digest', h.Digest)
    .set('signature', h.Signature)
    .send(body);
}

describe('ActivityPub Inbox — per actor', () => {
  it('a Follow to the WRITER persists a follower scoped to that actor + signed Accept from the writer', async () => {
    const body = JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      id: 'https://remote.example/activities/follow/w1',
      type: 'Follow',
      actor: REMOTE_ACTOR_ID,
      object: writerId,
    });
    const res = await postInbox(`/users/${WRITER_USERNAME}/inbox`, body);
    expect(res.status).toBe(202);

    const [follower] = await getDb()
      .select()
      .from(followers)
      .where(
        and(eq(followers.actorUsername, WRITER_USERNAME), eq(followers.actorId, REMOTE_ACTOR_ID)),
      );
    expect(follower).toBeDefined();
    expect(follower?.inbox).toBe(REMOTE_INBOX);
    // Not a follower of any edition.
    expect(await countFollowers({ actorUsername: NEWS })).toBe(0);

    const accept = outboundPosts.find((p) => p.url === REMOTE_INBOX);
    expect(accept).toBeDefined();
    const acceptHeaders = accept?.init.headers as Record<string, string> | undefined;
    expect(acceptHeaders?.Signature).toContain(`keyId="${writerId}#main-key"`);
    const acceptBody = JSON.parse((accept?.init.body as string) ?? '{}');
    expect(acceptBody.type).toBe('Accept');
    expect(acceptBody.actor).toBe(writerId);
  });

  it('the shared /inbox routes a Follow to the actor named in object (edition)', async () => {
    const body = JSON.stringify({
      id: 'https://remote.example/activities/follow/e1',
      type: 'Follow',
      actor: REMOTE_ACTOR_ID,
      object: newsId,
    });
    const res = await postInbox('/inbox', body);
    expect(res.status).toBe(202);
    expect(await countFollowers({ actorUsername: NEWS, actorId: REMOTE_ACTOR_ID })).toBe(1);
  });

  it('rejects a missing signature with 401, no follower persisted', async () => {
    const body = JSON.stringify({ type: 'Follow', actor: REMOTE_ACTOR_ID, object: writerId });
    const res = await request(app)
      .post(`/users/${WRITER_USERNAME}/inbox`)
      .set('content-type', 'application/activity+json')
      .set('host', DOMAIN)
      .set('date', new Date().toUTCString())
      .set('digest', computeDigest(body))
      .send(body);
    expect(res.status).toBe(401);
    expect(await countFollowers({})).toBe(0);
  });

  it('rejects a tampered body (digest mismatch) with 401', async () => {
    const original = JSON.stringify({ type: 'Follow', actor: REMOTE_ACTOR_ID, object: writerId });
    const h = signedInbox(original, `/users/${WRITER_USERNAME}/inbox`);
    const tampered = JSON.stringify({
      type: 'Follow',
      actor: 'https://evil.example/x',
      object: writerId,
    });
    const res = await request(app)
      .post(`/users/${WRITER_USERNAME}/inbox`)
      .set('content-type', 'application/activity+json')
      .set('host', DOMAIN)
      .set('date', h.Date)
      .set('digest', h.Digest)
      .set('signature', h.Signature)
      .send(tampered);
    expect(res.status).toBe(401);
  });

  it('rejects a Follow whose host header is not the apex (proxy/host mismatch)', async () => {
    const body = JSON.stringify({ type: 'Follow', actor: REMOTE_ACTOR_ID, object: writerId });
    const h = signedInbox(body, `/users/${WRITER_USERNAME}/inbox`);
    const res = await request(app)
      .post(`/users/${WRITER_USERNAME}/inbox`)
      .set('content-type', 'application/activity+json')
      .set('host', 'api.globalworldjournal.com') // proxied origin host, NOT the apex
      .set('date', h.Date)
      .set('digest', h.Digest)
      .set('signature', h.Signature)
      .send(body);
    expect(res.status).toBe(401);
  });

  it('rejects a Follow whose actor does not match the signer (impersonation) with 401', async () => {
    // Validly signed by the remote key (signature + digest + apex host all pass),
    // but the activity claims a DIFFERENT actor than the signer — a forged
    // identity. Must be rejected before any follower is persisted.
    const body = JSON.stringify({
      id: 'https://remote.example/activities/follow/spoof',
      type: 'Follow',
      actor: 'https://victim.example/users/victim',
      object: writerId,
    });
    const res = await postInbox(`/users/${WRITER_USERNAME}/inbox`, body);
    expect(res.status).toBe(401);
    expect(await countFollowers({})).toBe(0);
  });

  it('Undo(Follow) removes only the scoped follower', async () => {
    await insertFollower({
      actorUsername: WRITER_USERNAME,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });
    await insertFollower({
      actorUsername: NEWS,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });

    const body = JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      id: 'https://remote.example/activities/undo/1',
      type: 'Undo',
      actor: REMOTE_ACTOR_ID,
      object: { type: 'Follow', actor: REMOTE_ACTOR_ID, object: writerId },
    });
    const res = await postInbox(`/users/${WRITER_USERNAME}/inbox`, body);
    expect(res.status).toBe(202);
    expect(await countFollowers({ actorUsername: WRITER_USERNAME })).toBe(0);
    // The edition follow is untouched.
    expect(await countFollowers({ actorUsername: NEWS })).toBe(1);
  });

  it('Delete of an actor removes it from every actor it followed', async () => {
    await insertFollower({
      actorUsername: WRITER_USERNAME,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });
    await insertFollower({
      actorUsername: NEWS,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });

    const body = JSON.stringify({
      id: 'https://remote.example/activities/delete/1',
      type: 'Delete',
      actor: REMOTE_ACTOR_ID,
      object: REMOTE_ACTOR_ID,
    });
    const res = await postInbox('/inbox', body);
    expect(res.status).toBe(202);
    expect(await countFollowers({ actorId: REMOTE_ACTOR_ID })).toBe(0);
  });

  it('Delete of an actor its own server reports gone (410) removes it, though its key is gone', async () => {
    await insertFollower({
      actorUsername: NEWS,
      actorId: GONE_ACTOR_ID,
      inbox: GONE_INBOX,
      followedAt: new Date(),
    });
    const body = JSON.stringify({
      id: `${GONE_ACTOR_ID}#delete`,
      type: 'Delete',
      actor: GONE_ACTOR_ID,
      object: GONE_ACTOR_ID,
    });
    const res = await postInbox('/inbox', body, `${GONE_ACTOR_ID}#main-key`);
    expect(res.status).toBe(202);
    expect(await countFollowers({ actorId: GONE_ACTOR_ID })).toBe(0);
  });

  it('anything else signed by a gone actor is refused', async () => {
    await insertFollower({
      actorUsername: NEWS,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });
    const goneKey = `${GONE_ACTOR_ID}#main-key`;
    const follow = JSON.stringify({ type: 'Follow', actor: GONE_ACTOR_ID, object: newsId });
    expect((await postInbox('/inbox', follow, goneKey)).status).toBe(401);
    // A gone signer cannot delete someone else.
    const forged = JSON.stringify({
      type: 'Delete',
      actor: GONE_ACTOR_ID,
      object: REMOTE_ACTOR_ID,
    });
    expect((await postInbox('/inbox', forged, goneKey)).status).toBe(401);
    expect(await countFollowers({ actorId: REMOTE_ACTOR_ID })).toBe(1);
    expect(await countFollowers({ actorId: GONE_ACTOR_ID })).toBe(0);
  });
});

describe('ActivityPub Followers collection — per actor', () => {
  it('reports a page of actor ids for one actor only', async () => {
    await insertFollower({
      actorUsername: WRITER_USERNAME,
      actorId: REMOTE_ACTOR_ID,
      inbox: REMOTE_INBOX,
      followedAt: new Date(),
    });
    const head = await request(app)
      .get(`/users/${WRITER_USERNAME}/followers`)
      .set('accept', ACTIVITY_JSON());
    expect(head.body.totalItems).toBe(1);
    const page = await request(app)
      .get(`/users/${WRITER_USERNAME}/followers?page=1`)
      .set('accept', ACTIVITY_JSON());
    expect(page.body.orderedItems).toEqual([REMOTE_ACTOR_ID]);

    // The edition has no followers.
    const editionHead = await request(app)
      .get(`/users/${NEWS}/followers`)
      .set('accept', ACTIVITY_JSON());
    expect(editionHead.body.totalItems).toBe(0);
  });
});

describe('ActivityPub publish delivery — writer Create + edition Announce', () => {
  it('a roster-author article: writer Creates to its followers, edition Announces to its followers', async () => {
    // The writer's follower and the en-edition's follower are different remote inboxes.
    const writerInbox = 'https://remote.example/users/wfollower/inbox';
    const editionInbox = 'https://remote.example/users/efollower/inbox';
    await insertFollower({
      actorUsername: WRITER_USERNAME,
      actorId: 'https://remote.example/users/wfollower',
      inbox: writerInbox,
      followedAt: new Date(),
    });
    await insertFollower({
      actorUsername: NEWS,
      actorId: 'https://remote.example/users/efollower',
      inbox: editionInbox,
      followedAt: new Date(),
    });

    await seedPublished({ title: 'Federated Headline', language: 'en', author: WRITER_NAME });
    expect(outboundPosts).toHaveLength(2);

    // Writer delivers a Create to its follower, signed by the writer.
    const createDelivery = outboundPosts.find((p) => p.url === writerInbox);
    expect(createDelivery).toBeDefined();
    const createBody = JSON.parse((createDelivery?.init.body as string) ?? '{}');
    expect(createBody.type).toBe('Create');
    expect(createBody.actor).toBe(writerId);
    expect(createBody.object.attributedTo).toBe(writerId);
    const createHeaders = createDelivery?.init.headers as Record<string, string> | undefined;
    expect(createHeaders?.Signature).toContain(`keyId="${writerId}#main-key"`);

    // Edition delivers an Announce of the SAME Note id to its follower, signed by the edition.
    const announceDelivery = outboundPosts.find((p) => p.url === editionInbox);
    expect(announceDelivery).toBeDefined();
    const announceBody = JSON.parse((announceDelivery?.init.body as string) ?? '{}');
    expect(announceBody.type).toBe('Announce');
    expect(announceBody.actor).toBe(newsId);
    // object is the Note id authored by the writer (a string ref → boost, not a copy).
    expect(announceBody.object).toBe(createBody.object.id);
    const announceHeaders = announceDelivery?.init.headers as Record<string, string> | undefined;
    expect(announceHeaders?.Signature).toContain(`keyId="${newsId}#main-key"`);
  });

  it('a non-roster byline: the edition authors the Create directly (no Announce)', async () => {
    const editionInbox = 'https://remote.example/users/efollower2/inbox';
    await insertFollower({
      actorUsername: NEWS,
      actorId: 'https://remote.example/users/efollower2',
      inbox: editionInbox,
      followedAt: new Date(),
    });

    await seedPublished({ title: 'Wire Report', language: 'en', author: 'Reuters Staff' });
    expect(outboundPosts).toHaveLength(1);

    const delivery = outboundPosts.find((p) => p.url === editionInbox);
    expect(delivery).toBeDefined();
    const body = JSON.parse((delivery?.init.body as string) ?? '{}');
    expect(body.type).toBe('Create');
    expect(body.actor).toBe(newsId);
    expect(body.object.attributedTo).toBe(newsId);
    // No Announce was sent (no writer actor for a non-roster byline).
    expect(
      outboundPosts.some((p) => {
        const parsed = JSON.parse((p.init.body as string) ?? '{}');
        return parsed.type === 'Announce';
      }),
    ).toBe(false);
  });

  it('publish with no followers is a no-op (no outbound delivery)', async () => {
    await seedPublished({ title: 'Lonely Story', author: WRITER_NAME });
    expect(
      outboundPosts.filter((p) => (p.init.method ?? 'GET').toUpperCase() === 'POST'),
    ).toHaveLength(0);
  });
});

describe('ActivityPub edit and retraction — Update / Delete of the delivered Note', () => {
  const writerInbox = 'https://remote.example/users/wfollower/inbox';
  const editionInbox = 'https://remote.example/users/efollower/inbox';

  beforeEach(async () => {
    await insertFollower({
      actorUsername: WRITER_USERNAME,
      actorId: 'https://remote.example/users/wfollower',
      inbox: writerInbox,
      followedAt: new Date(),
    });
    await insertFollower({
      actorUsername: NEWS,
      actorId: 'https://remote.example/users/efollower',
      inbox: editionInbox,
      followedAt: new Date(),
    });
  });

  const delivered = (type: string) =>
    outboundPosts
      .map((post) => ({ url: post.url, body: JSON.parse((post.init.body as string) ?? '{}') }))
      .filter((post) => post.body.type === type);

  it('a visible edit sends the writer-signed Update of the same Note to writer and edition followers', async () => {
    const article = await seedPublished({ title: 'First Take', author: WRITER_NAME });
    const [create] = delivered('Create');
    const noteId = create?.body.object.id;
    expect(noteId).toMatch(new RegExp(`^${writerId}/articles/${article.id}/notes/\\d+$`));

    await articleService.update(article.id, { title: 'Second Take' });
    await drainOutbox();

    const updates = delivered('Update');
    expect(updates.map((u) => u.url).sort()).toEqual([editionInbox, writerInbox].sort());
    const update = updates[0]?.body;
    expect(update.actor).toBe(writerId);
    expect(update.object.id).toBe(noteId);
    expect(update.object.content).toContain('Second Take');
    expect(update.object.updated).toBeDefined();
  });

  it('unpublish sends a Delete (Tombstone) of the Note; re-publishing federates a NEW Note', async () => {
    const article = await seedPublished({ title: 'Pulled Story', author: WRITER_NAME });
    const firstNote = delivered('Create')[0]?.body.object.id;

    await articleService.unpublish(article.id);
    await drainOutbox();
    const deletes = delivered('Delete');
    expect(deletes.map((d) => d.url).sort()).toEqual([editionInbox, writerInbox].sort());
    expect(deletes[0]?.body).toMatchObject({
      actor: writerId,
      object: { id: firstNote, type: 'Tombstone' },
    });

    await articleService.publish(article.id);
    await drainOutbox();
    const creates = delivered('Create');
    expect(creates).toHaveLength(2);
    // A tombstoned id would be ignored by Mastodon: the new publication is a new Note.
    expect(creates[1]?.body.object.id).not.toBe(firstNote);
    expect(delivered('Announce')[1]?.body.object).toBe(creates[1]?.body.object.id);
  });

  it('deleting a published article sends the Delete too', async () => {
    const article = await seedPublished({ title: 'Deleted Story', author: 'Reuters Staff' });
    const note = delivered('Create')[0]?.body.object.id;

    await articleService.remove(article.id);
    await drainOutbox();

    const [deletion] = delivered('Delete');
    expect(deletion?.url).toBe(editionInbox);
    expect(deletion?.body).toMatchObject({
      actor: newsId,
      object: { id: note, type: 'Tombstone' },
    });
  });
});
