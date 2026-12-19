import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { CATEGORIES, type ArticleInput, type ArticleListQuery } from '@gwj/shared-types';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/client';
import { articleRevisions } from '../../db/schema/articleRevisions';
import { articles } from '../../db/schema/articles';
import { articleService, setDeliveryPlanner } from '../articleService';
import { jobsFor } from '../../channels/jobRepository';
import { NotFoundError } from '../../errors';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';

let testDb: TestDatabase;

/** The distribution actions queued for an article (with a planner registered). */
const plannedActions = async (id: string) => (await jobsFor(id)).map((job) => job.action);

const baseInput = (overrides: Partial<ArticleInput> = {}): ArticleInput => ({
  title: 'Global Equities Climb, Again!',
  category: CATEGORIES[0],
  language: 'en',
  author: 'Nate',
  body: '# Markets\n\nMarkets rose **today**.',
  status: 'draft',
  featured: 0,
  tags: [],
  seo: {},
  ...overrides,
});

const baseQuery = (overrides: Partial<ArticleListQuery> = {}): ArticleListQuery => ({
  page: 1,
  limit: 20,
  ...overrides,
});

beforeAll(async () => {
  testDb = await useTestDatabase();
});

afterEach(async () => {
  await testDb.truncateAll();
});

afterAll(async () => {
  await testDb.drop();
});

describe('edition bylines', () => {
  const author = 'Eleanor Vance';
  const byline = 'Inés Valcárcel';
  const published = (
    title: string,
    language: ArticleInput['language'],
    name = author,
    category: ArticleInput['category'] = 'Markets',
  ) =>
    articleService.create(
      baseInput({ title, category, language, author: name, status: 'published' }),
    );

  it('joins historical and new Spanish bylines before counting, searching or paging public results', async () => {
    const archived = await published('Bolsas europeas', 'es');
    // Simulate the stored author before the roster was split by edition.
    await getDb().update(articles).set({ author }).where(eq(articles.id, archived.id));
    const current = await published('Bolsas asiáticas', 'es');
    expect(current.author).toBe(byline);
    await articleService.create(
      baseInput({ title: 'Bolsas del jueves', category: 'Markets', language: 'es', author }),
    );
    const en = await published('Markets', 'en');
    const fr = await published('Marchés', 'fr');
    const outside = await published('Bolsas americanas', 'es', 'Firma invitada');
    expect(outside.author).toBe('Firma invitada');
    const guest = await articleService.list(baseQuery({ author: outside.author }));
    expect(guest.data.map((a) => a.id)).toEqual([outside.id]);
    // A name from another edition cannot be used to find the local profile.
    for (const query of [
      baseQuery({ author, language: 'es' }),
      baseQuery({ author: byline, language: 'en' }),
      baseQuery({ author: byline, language: 'fr' }),
    ]) {
      expect((await articleService.list(query)).pagination.total).toBe(0);
      expect((await articleService.search('bolsas', query)).pagination.total).toBe(0);
    }
    for (const category of ['Markets', undefined] as const) {
      const first = await articleService.list(
        baseQuery({ category, author: byline, language: 'es', limit: 1 }),
      );
      const second = await articleService.list(
        baseQuery({ category, author: byline, language: 'es', limit: 1, page: 2 }),
      );
      expect(first.pagination).toMatchObject({ total: 2, totalPages: 2 });
      const all = [...first.data, ...second.data];
      expect(all.map((a) => a.author)).toEqual([byline, byline]);
      expect(all.map((a) => a.id).sort()).toEqual([archived.id, current.id].sort());
      const found = await articleService.search(
        'bolsas',
        baseQuery({ category, author: byline, language: 'es' }),
      );
      expect(found.pagination.total).toBe(2);
      expect(found.data.map((a) => a.author)).toEqual([byline, byline]);
    }
    const es = await articleService.list(baseQuery({ author: byline }));
    const international = await articleService.list(baseQuery({ author }));
    expect(es.data.map((a) => a.id).sort()).toEqual([archived.id, current.id].sort());
    expect(international.data.map((a) => a.id).sort()).toEqual([en.id, fr.id].sort());
    expect(international.data.map((a) => a.author)).toEqual([author, author]);
    expect((await articleService.getBySlug(archived.slug)).author).toBe(byline);
    await articleService.recordView(archived.id);
    const popular = await articleService.popular({ days: 1, limit: 10, language: 'es' });
    expect(popular.map((a) => a.author)).toEqual([byline]);
    expect((await articleService.getById(archived.id)).author).toBe(author);
    expect((await articleService.getBySlug(outside.slug)).author).toBe(outside.author);
  });

  it('routes old articles to the correct desk before counting, even without an edition filter', async () => {
    const old = await published('Bolsas al cierre', 'es');
    const stored = 'Marcus Lin';
    await getDb().update(articles).set({ author: stored }).where(eq(articles.id, old.id));
    const tech = await published('Bolsas de empleo digital', 'es', stored, 'Tech');
    const current = await published('Bolsas al alza', 'es');
    expect((await articleService.getBySlug(old.slug)).author).toBe(byline);
    for (const query of [
      baseQuery({ author: byline }),
      baseQuery({ author: byline, language: 'es' }),
      baseQuery({ author: byline, category: 'Markets' }),
    ]) {
      const results = await articleService.list(query);
      expect(results.pagination.total).toBe(2);
      expect(results.data.map((a) => a.id).sort()).toEqual([old.id, current.id].sort());
      const search = await articleService.search('bolsas', { ...query, limit: 1, page: 3 });
      expect(search.data).toHaveLength(0);
      expect(search.pagination.total).toBe(2);
    }
    const wrongDesk = await articleService.list(baseQuery({ author: byline, category: 'Tech' }));
    expect(wrongDesk.pagination.total).toBe(0);
    const profile = await articleService.list(baseQuery({ author: tech.author }));
    expect(profile.data.map((a) => a.id)).toEqual([tech.id]);
    const corrected = await articleService.update(old.id, {
      author: stored,
      title: 'La bolsa sube',
    });
    expect(corrected.author).toBe(stored);
    expect((await articleService.update(old.id, { author: byline })).author).toBe(stored);
    expect((await articleService.getBySlug(old.slug)).author).toBe(byline);
    expect(await articleService.listRevisions(old.id)).toHaveLength(1);
  });

  it('uses the new headline when assigning staff on create, reassignment, section moves and first publication', async () => {
    const title = 'La bolsa sube';
    const created = await published(title, 'es', author, 'Tech');
    expect(created.author).toBe('Clara Valdés');
    const moved = await published('Bolsas al cierre', 'es');
    const reassigned = await articleService.update(moved.id, { title, category: 'Tech' });
    expect(reassigned.author).toBe(created.author);
    const guest = await published(title, 'es', 'Firma invitada', 'Tech');
    expect((await articleService.update(guest.id, { author })).author).toBe(created.author);
    const draft = await articleService.create(
      baseInput({ title, language: 'es', category: 'Tech' }),
    );
    await getDb().update(articles).set({ author }).where(eq(articles.id, draft.id));
    expect((await articleService.publish(draft.id)).author).toBe(created.author);
    expect((await articleService.update(draft.id, { language: 'en' })).author).toBe('Marcus Lin');
  });

  it('retains the original stored actor on a round trip through the editor and an article correction', async () => {
    const legacy = await published('Mercados de hoy', 'es');
    await getDb().update(articles).set({ author }).where(eq(articles.id, legacy.id));
    const saved = await articleService.update(legacy.id, { author: byline });
    expect(saved.author).toBe(author);
    expect(await articleService.listRevisions(legacy.id)).toHaveLength(0);
    const corrected = await articleService.update(legacy.id, {
      author: byline,
      deck: 'Nuevo balance',
    });
    expect(corrected.author).toBe(author);
    expect((await articleService.getBySlug(legacy.slug)).author).toBe(byline);
    expect((await articleService.update(legacy.id, { author: 'Firma invitada' })).author).toBe(
      'Firma invitada',
    );
  });

  it('uses the edition identity on first publication, including existing drafts', async () => {
    const draft = await articleService.create(
      baseInput({ language: 'es', category: 'Markets', author }),
    );
    await getDb().update(articles).set({ author }).where(eq(articles.id, draft.id));
    expect((await articleService.publish(draft.id)).author).toBe(byline);
    const moved = await articleService.create(
      baseInput({ language: 'en', category: 'Markets', author }),
    );
    expect((await articleService.update(moved.id, { language: 'es' })).author).toBe(byline);
    expect((await articleService.update(moved.id, { language: 'fr' })).author).toBe(author);
    const shared = await published('Elecciones', 'es', 'Lucía Ferrer', 'Politics');
    expect(shared.author).toBe('Lucía Ferrer');
  });
});

describe('articleService', () => {
  it('generates a slug from the title', async () => {
    const article = await articleService.create(baseInput());
    expect(article.slug).toBe('global-equities-climb-again');
  });

  it('appends a numeric suffix on slug collision', async () => {
    const a = await articleService.create(baseInput());
    const b = await articleService.create(baseInput());
    const c = await articleService.create(baseInput());
    expect(a.slug).toBe('global-equities-climb-again');
    expect(b.slug).toBe('global-equities-climb-again-2');
    expect(c.slug).toBe('global-equities-climb-again-3');
  });

  it('publish() sets status and stamps publishedAt', async () => {
    const draft = await articleService.create(baseInput());
    expect(draft.status).toBe('draft');
    expect(draft.publishedAt).toBeNull();

    const published = await articleService.publish(draft.id);
    expect(published.status).toBe('published');
    expect(published.publishedAt).not.toBeNull();
  });

  it('re-publish after unpublish restores the original publishedAt', async () => {
    const draft = await articleService.create(baseInput());
    const first = await articleService.publish(draft.id);
    expect(first.publishedAt).not.toBeNull();
    expect(first.firstPublishedAt).toBe(first.publishedAt);

    const unpublished = await articleService.unpublish(draft.id);
    expect(unpublished.publishedAt).toBeNull();
    expect(unpublished.firstPublishedAt).toBe(first.publishedAt);

    await new Promise((r) => setTimeout(r, 15));
    const second = await articleService.publish(draft.id);
    expect(second.publishedAt).toBe(first.publishedAt);

    // The same holds for the status patch the CMS/MCP can send.
    await articleService.update(draft.id, { status: 'draft' });
    const viaPatch = await articleService.update(draft.id, { status: 'published' });
    expect(viaPatch.publishedAt).toBe(first.publishedAt);
  });

  it('public list excludes drafts', async () => {
    await articleService.create(baseInput({ title: 'Draft One' }));
    const toPublish = await articleService.create(baseInput({ title: 'Published One' }));
    await articleService.publish(toPublish.id);

    const result = await articleService.list(baseQuery());
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.title).toBe('Published One');
    expect(result.pagination.total).toBe(1);
  });

  it('admin list (includeAll) returns drafts', async () => {
    await articleService.create(baseInput({ title: 'Draft One' }));
    const toPublish = await articleService.create(baseInput({ title: 'Published One' }));
    await articleService.publish(toPublish.id);

    const result = await articleService.list(baseQuery(), { includeAll: true });
    expect(result.data).toHaveLength(2);
  });

  it('update() applies a partial patch', async () => {
    const article = await articleService.create(baseInput({ deck: 'Old deck' }));
    const updated = await articleService.update(article.id, { deck: 'New deck' });
    expect(updated.deck).toBe('New deck');
    expect(updated.title).toBe(article.title);
    // Untouched slug stays stable when the title is unchanged.
    expect(updated.slug).toBe(article.slug);
  });

  it('update() re-slugs when the title changes', async () => {
    const article = await articleService.create(baseInput({ title: 'First Title' }));
    const updated = await articleService.update(article.id, { title: 'Second Title' });
    expect(updated.slug).toBe('second-title');
  });

  it('getBySlug() only returns published articles', async () => {
    const draft = await articleService.create(baseInput({ title: 'Hidden Draft' }));
    await expect(articleService.getBySlug(draft.slug)).rejects.toThrow();

    await articleService.publish(draft.id);
    const found = await articleService.getBySlug(draft.slug);
    expect(found.id).toBe(draft.id);
  });
});

describe('articleService — PostgreSQL semantics', () => {
  it('mints 24-hex ids (the record id format, see db/ids.ts)', async () => {
    const article = await articleService.create(baseInput());
    expect(article.id).toMatch(/^[0-9a-f]{24}$/);
  });

  it('a malformed or unknown id is a 404, never a 500', async () => {
    await expect(articleService.getById('not-an-id')).rejects.toBeInstanceOf(NotFoundError);
    await expect(articleService.getById('0123456789abcdef01234567')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(articleService.update('nope', { deck: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(articleService.remove('0123456789abcdef01234567')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('omits absent optional fields from the DTO', async () => {
    const article = await articleService.create(baseInput());
    expect('deck' in article && article.deck !== undefined).toBe(false);
    expect(article.heroImage).toBeUndefined();
    expect(article.seo).toEqual({
      metaTitle: undefined,
      metaDescription: undefined,
      ogImage: undefined,
    });
  });

  it('round-trips the sub-documents (heroImage, seo) and tags', async () => {
    const article = await articleService.create(
      baseInput({
        heroImage: { url: 'https://cdn.example.test/a.jpg', alt: 'Alt', caption: 'A caption' },
        seo: { metaTitle: 'Meta' },
        tags: ['a', 'b'],
      }),
    );
    const read = await articleService.getById(article.id);
    expect(read.heroImage).toEqual({
      url: 'https://cdn.example.test/a.jpg',
      alt: 'Alt',
      caption: 'A caption',
    });
    expect(read.seo.metaTitle).toBe('Meta');
    expect(read.tags).toEqual(['a', 'b']);
  });

  it('a patch that changes nothing is a no-op save: updatedAt does not move', async () => {
    const article = await articleService.create(baseInput({ deck: 'Same' }));
    await new Promise((r) => setTimeout(r, 15));
    const same = await articleService.update(article.id, { deck: 'Same', tags: [] });
    expect(same.updatedAt).toBe(article.updatedAt);
    const changed = await articleService.update(article.id, { deck: 'Different' });
    expect(changed.updatedAt > article.updatedAt).toBe(true);
  });

  it('queues distribution in the transaction of each change: publish, update, retract', async () => {
    const unregister = setDeliveryPlanner(() => ['ch']);
    try {
      const draft = await articleService.create(baseInput());
      await articleService.update(draft.id, { deck: 'Draft edit' });
      await articleService.publish(draft.id);
      await articleService.publish(draft.id);
      await articleService.update(draft.id, { deck: 'Correction' });
      await articleService.update(draft.id, { featured: 1 });
      await articleService.unpublish(draft.id);
      await articleService.update(draft.id, { status: 'published' });
      expect(await plannedActions(draft.id)).toEqual(['publish', 'update', 'retract', 'publish']);

      const born = await articleService.create(
        baseInput({ title: 'Born live', status: 'published' }),
      );
      await articleService.remove(born.id);
      expect(await plannedActions(born.id)).toEqual(['publish', 'retract']);
    } finally {
      unregister();
    }
  });

  it('a refused change queues nothing, and deleting a never-published draft retracts nothing', async () => {
    const unregister = setDeliveryPlanner(() => ['ch']);
    try {
      const taken = await articleService.create(baseInput({ title: 'Taken' }));
      const draft = await articleService.create(baseInput({ title: 'Other' }));
      await expect(
        articleService.update(draft.id, { status: 'published', slug: taken.slug }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await plannedActions(draft.id)).toEqual([]);

      await articleService.remove(draft.id);
      expect(await plannedActions(draft.id)).toEqual([]);
    } finally {
      unregister();
    }
  });

  it('answers 404 for an unknown article or a revision of another article', async () => {
    const a = await articleService.create(baseInput({ title: 'A', deck: 'one' }));
    const b = await articleService.create(baseInput({ title: 'B' }));
    await articleService.update(a.id, { deck: 'two' });
    const [revisionOfA] = await articleService.listRevisions(a.id);
    await expect(articleService.listRevisions('f'.repeat(24))).rejects.toMatchObject({
      status: 404,
    });
    await expect(articleService.getRevision(b.id, revisionOfA?.id ?? 0)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('articleService — scheduled publishing', () => {
  const at = (iso: string) => new Date(iso);

  it('publishes a scheduled draft once it is due — not before — and is distributed once', async () => {
    const unregister = setDeliveryPlanner(() => ['ch']);
    try {
      const draft = await articleService.create(
        baseInput({ title: 'Morning briefing', scheduledAt: '2026-10-11T07:00:00.000Z' }),
      );
      expect(draft.scheduledAt).toBe('2026-10-11T07:00:00.000Z');

      expect(await articleService.publishDue(at('2026-10-11T06:59:59Z'))).toEqual([]);
      expect(await articleService.publishDue(at('2026-10-11T07:00:00Z'))).toEqual([draft.id]);
      // A second tick (or a second backend task) finds nothing left to do.
      expect(await articleService.publishDue(at('2026-10-11T07:00:30Z'))).toEqual([]);

      const live = await articleService.getById(draft.id);
      expect(live.status).toBe('published');
      expect(live.scheduledAt).toBeNull();
      expect(live.publishedAt).toBe('2026-10-11T07:00:00.000Z');
      expect(await plannedActions(draft.id)).toEqual(['publish']);
      expect((await articleService.listRevisions(draft.id))[0]?.actor).toBe('scheduler');
    } finally {
      unregister();
    }
  });

  it('a cancelled or moved schedule is respected; publishing by hand clears it', async () => {
    const cancelled = await articleService.create(
      baseInput({ title: 'Cancelled', scheduledAt: '2026-10-11T07:00:00.000Z' }),
    );
    await articleService.update(cancelled.id, { scheduledAt: null });
    const moved = await articleService.create(
      baseInput({ title: 'Moved', scheduledAt: '2026-10-11T07:00:00.000Z' }),
    );
    await articleService.update(moved.id, { scheduledAt: '2026-10-12T07:00:00.000Z' });
    expect(await articleService.publishDue(at('2026-10-11T08:00:00Z'))).toEqual([]);

    const byHand = await articleService.publish(moved.id);
    expect(byHand.scheduledAt).toBeNull();
  });

  it('refuses to schedule an article that is live or being published', async () => {
    await expect(
      articleService.create(
        baseInput({
          title: 'Contradiction',
          status: 'published',
          scheduledAt: '2026-10-11T07:00:00.000Z',
        }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    const live = await articleService.create(baseInput({ title: 'Live', status: 'published' }));
    await expect(
      articleService.update(live.id, { scheduledAt: '2026-10-11T07:00:00.000Z' }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('articleService — corrections', () => {
  it('appends dated public corrections that a restore leaves in place', async () => {
    const article = await articleService.create(
      baseInput({ title: 'Vote set for Tuesday', status: 'published' }),
    );
    await articleService.update(article.id, { title: 'Vote set for Wednesday' });
    const corrected = await articleService.addCorrection(
      article.id,
      'An earlier version misstated the day of the vote.',
      'harper',
    );
    expect(corrected.corrections).toEqual([
      { at: expect.any(String), text: 'An earlier version misstated the day of the vote.' },
    ]);
    expect((await articleService.listRevisions(article.id))[0]?.actor).toBe('harper');

    const [, beforeTitleFix] = await articleService.listRevisions(article.id);
    const restored = await articleService.restoreRevision(article.id, beforeTitleFix?.id ?? 0);
    expect(restored.title).toBe('Vote set for Tuesday');
    expect(restored.corrections).toHaveLength(1);

    const publicView = await articleService.getBySlug(article.slug);
    expect(publicView.corrections).toHaveLength(1);
  });
});

describe('articleService.restoreRevision — photo credits', () => {
  it('drops the outlet credits that history recorded before the rule', async () => {
    const article = await articleService.create(
      baseInput({
        heroImage: { url: 'https://cdn.example.test/a.webp', alt: 'Traders', caption: 'Traders.' },
      }),
    );
    await articleService.update(article.id, { title: 'Later title' });
    const [revision] = await articleService.listRevisions(article.id);
    const revisionId = revision?.id ?? 0;
    await getDb()
      .update(articleRevisions)
      .set({
        snapshot: sql`jsonb_set(jsonb_set(${articleRevisions.snapshot}, '{heroImage,caption}', '"Traders in New York. Brendan McDermid | Reuters"'), '{body}', to_jsonb(${articleRevisions.snapshot}->>'body' || E'\n\n_(AP Photo/Hadi Mizban)_'))`,
      })
      .where(eq(articleRevisions.id, revisionId));

    const restored = await articleService.restoreRevision(article.id, revisionId);
    expect(restored.heroImage?.caption).toBe('Traders in New York.');
    expect(restored.body).toBe('# Markets\n\nMarkets rose **today**.');
  });
});

describe('articleService — edition language', () => {
  it('refuses text written in another language than the edition', async () => {
    await expect(
      articleService.create(
        baseInput({
          title: 'Collision ferroviaire en Espagne : au moins 68 morts et plus de 100 blessés',
          body: 'Two high-speed trains collided south of Madrid on Wednesday, killing at least 68 people.',
        }),
      ),
    ).rejects.toMatchObject({
      status: 400,
      details: { wrongLanguage: [{ field: 'title', language: 'fr' }] },
    });
  });

  it('judges an edit on what it changes, and a move to another edition on all of it', async () => {
    const article = await articleService.create(
      baseInput({
        body: 'Markets rose on Tuesday as the dollar fell against the euro and the yen.',
      }),
    );
    await expect(
      articleService.update(article.id, {
        deck: 'Les marchés ont progressé mardi après la baisse du dollar.',
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(articleService.update(article.id, { language: 'fr' })).rejects.toMatchObject({
      status: 400,
      details: { wrongLanguage: [{ field: 'body', language: 'en' }] },
    });
    const edited = await articleService.update(article.id, { title: 'Markets rise again' });
    expect(edited.title).toBe('Markets rise again');
  });

  it('will not publish a draft stored in another language than its edition', async () => {
    const draft = await articleService.create(baseInput({ body: 'Markets rose on Tuesday.' }));
    // A draft saved before the rule existed, mislabeled as French.
    await getDb()
      .update(articles)
      .set({
        language: 'fr',
        body: 'Markets rose on Tuesday as the dollar fell against the euro and the yen.',
      })
      .where(eq(articles.id, draft.id));
    await expect(articleService.publish(draft.id)).rejects.toMatchObject({ status: 400 });
    expect((await articleService.getById(draft.id)).status).toBe('draft');
  });
});

describe('articleService.list — sort', () => {
  it('latest ignores the featured rank; the default stays editorial', async () => {
    const lead = await articleService.create(
      baseInput({ title: 'Older lead', featured: 9, status: 'published' }),
    );
    await new Promise((r) => setTimeout(r, 15));
    const fresh = await articleService.create(
      baseInput({ title: 'Fresh brief', status: 'published' }),
    );
    expect((await articleService.list(baseQuery())).data.map((a) => a.id)).toEqual([
      lead.id,
      fresh.id,
    ]);
    expect(
      (await articleService.list(baseQuery({ sort: 'latest' }))).data.map((a) => a.id),
    ).toEqual([fresh.id, lead.id]);
  });
});

describe('articleService — views and Most Popular', () => {
  const at = (iso: string) => new Date(iso);

  it('ranks an edition by views over the window; drafts and unknown ids count nothing', async () => {
    const quiet = await articleService.create(baseInput({ title: 'Quiet', status: 'published' }));
    const busy = await articleService.create(baseInput({ title: 'Busy', status: 'published' }));
    const spanish = await articleService.create(
      baseInput({ title: 'Noticia', language: 'es', status: 'published' }),
    );
    const draft = await articleService.create(baseInput({ title: 'Draft' }));

    const today = at('2026-10-10T12:00:00Z');
    await articleService.recordView(quiet.id, today);
    for (let i = 0; i < 3; i += 1) await articleService.recordView(busy.id, today);
    await articleService.recordView(spanish.id, today);
    await articleService.recordView(draft.id, today);
    await articleService.recordView('f'.repeat(24), today);
    await articleService.recordView('not-an-id', today);

    const popular = await articleService.popular({ language: 'en', days: 1, limit: 6 }, today);
    expect(popular.map((a) => a.title)).toEqual(['Busy', 'Quiet']);
    const es = await articleService.popular({ language: 'es', days: 1, limit: 6 }, today);
    expect(es.map((a) => a.title)).toEqual(['Noticia']);
  });

  it('only counts days inside the window, and stops ranking an unpublished story', async () => {
    const old = await articleService.create(baseInput({ title: 'Old news', status: 'published' }));
    const fresh = await articleService.create(baseInput({ title: 'Fresh', status: 'published' }));
    for (let i = 0; i < 5; i += 1)
      await articleService.recordView(old.id, at('2026-10-07T12:00:00Z'));
    await articleService.recordView(fresh.id, at('2026-10-09T23:59:00Z'));

    const now = at('2026-10-10T08:00:00Z');
    expect(
      (await articleService.popular({ language: 'en', days: 2, limit: 6 }, now)).map(
        (a) => a.title,
      ),
    ).toEqual(['Fresh']);
    expect(
      (await articleService.popular({ language: 'en', days: 7, limit: 6 }, now)).map(
        (a) => a.title,
      ),
    ).toEqual(['Old news', 'Fresh']);

    await articleService.unpublish(old.id);
    expect(
      (await articleService.popular({ language: 'en', days: 7, limit: 6 }, now)).map(
        (a) => a.title,
      ),
    ).toEqual(['Fresh']);
  });
});

describe('Atomic correction handling', () => {
  it('registers closing notices when published, preserving normal prose and quoted copy', async () => {
    const body = 'The vote.\n\n> **Correction.** Quoted material.';
    const draft = await articleService.create(
      baseInput({ body: `${body}\n\n**Correction.** The vote was yesterday.` }),
    );
    expect(draft.corrections).toEqual([]);
    const story = await articleService.publish(draft.id);
    expect(story.body).toBe(body);
    expect(story.corrections).toEqual([
      { at: expect.any(String), text: 'The vote was yesterday.' },
    ]);
    const notice = await articleService.addCorrection(story.id, 'The vote was yesterday.');
    expect(notice.updatedAt).toBe(story.updatedAt);
    const french = await articleService.create(
      baseInput({
        status: 'published',
        language: 'fr',
        body: 'Le vote.\n\n**Rectificatif.** Le vote a eu lieu hier.',
      }),
    );
    expect(french.body).toBe('Le vote.');
    expect(french.corrections).toHaveLength(1);
  });

  it('persists exactly one revision, rejects stale changes and never publishes a draft through correction', async () => {
    const story = await articleService.create(
      baseInput({ status: 'published', language: 'es', body: 'El texto.' }),
    );
    const patch = {
      body: 'El voto.\n\n**Corrección.** La votación fue ayer.',
      expectedUpdatedAt: story.updatedAt,
      correction: { text: 'La votación fue ayer.' },
    };
    const after = await articleService.update(story.id, patch);
    expect(after.body).toBe('El voto.');
    expect(after.corrections).toHaveLength(1);
    await expect(
      articleService.update(story.id, { ...patch, expectedUpdatedAt: new Date(0).toISOString() }),
    ).rejects.toThrow('article changed');
    expect(await articleService.listRevisions(story.id)).toHaveLength(1);
    const draft = await articleService.create(baseInput());
    await expect(articleService.update(draft.id, { correction: patch.correction })).rejects.toThrow(
      'published story',
    );
  });
});

it('holds incomplete editorial formats on every route to publication', async () => {
  const input = baseInput({ kicker: 'GWJ Live', body: '## Session opens\n\nReport.' });
  await expect(articleService.create({ ...input, status: 'published' })).rejects.toThrow(
    'dated updates',
  );
  const draft = await articleService.create(input);
  await expect(articleService.publish(draft.id)).rejects.toThrow('dated updates');
  const live = await articleService.update(draft.id, {
    status: 'published',
    body: '## 2026-01-01 10:00 UTC — Session opens\n\nReport.',
  });
  expect(live.status).toBe('published');
  await expect(articleService.update(live.id, { body: input.body })).rejects.toThrow(
    'dated updates',
  );
});

it('returns timestamps and public field names without any draft, previous text or actor', async () => {
  const { storyChanges } = await import('../../db/repositories/revisionRepository');
  const draft = await articleService.create(baseInput({ title: 'Embargo' }));
  expect(await storyChanges(draft.slug)).toBeNull();
  await articleService.update(draft.id, { body: 'Confidential draft' });
  const story = await articleService.update(draft.id, {
    title: 'First story',
    body: 'Original copy.',
    status: 'published',
  });
  await articleService.update(story.id, { title: 'Updated', body: 'The vote passed.' }, 'staff');
  await articleService.update(story.id, { featured: 1, tags: ['Senate'] });
  expect(await storyChanges(story.slug)).toEqual({
    data: [{ at: expect.any(String), fields: ['headline', 'body'] }],
  });
  await articleService.unpublish(story.id);
  expect(await storyChanges(story.slug)).toBeNull();
});
