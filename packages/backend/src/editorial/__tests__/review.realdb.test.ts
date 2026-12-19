import { afterAll, beforeAll, expect, test } from 'bun:test';
import { getDb } from '../../db/client';
import { articles } from '../../db/schema/articles';
import { articleService } from '../../services/articleService';
import { useTestDatabase, type TestDatabase } from '../../test/postgres';
import { planReview, reviewFile, reviewPackage } from '../review';
import { assertReviewDatabase } from '../reviewCli';

let db: TestDatabase;
beforeAll(async () => {
  db = await useTestDatabase();
});
afterAll(async () => {
  await db.drop();
});

test('the CLI refuses even a fully migrated database with another name', async () => {
  await expect(assertReviewDatabase()).rejects.toThrow('Unexpected database');
});

test('all eight reviews preserve old corrections, timestamps, slugs and revision history', async () => {
  const rows = reviewPackage.parse(await Bun.file(reviewFile).json());
  const note = 'Una versión anterior citó un mes incorrecto.';
  const prior = { text: 'Earlier correction.', at: '2026-12-18T06:00:00.000Z' };
  const heroImage = { url: 'https://cdn.example.test/photo.jpg', alt: 'Photo' };
  for (const row of rows) {
    const published = new Date(prior.at);
    const body = row.correction ? 'Initial story.' : `Texto.\n\n**Corrección.** ${note}`;
    await getDb()
      .insert(articles)
      .values({
        id: row.id,
        title: row.originalTitle,
        slug: row.id,
        language: row.language,
        category: 'World',
        translationGroupId: row.id,
        author: 'Staff',
        status: 'published',
        body,
        heroImage,
        seo: { ogImage: heroImage.url },
        corrections: [prior],
        firstPublishedAt: published,
        publishedAt: published,
        updatedAt: new Date(row.updatedAt),
      });
    const live = await articleService.getById(row.id);
    const patch = planReview(row, live);
    expect(await articleService.listRevisions(row.id)).toHaveLength(0);
    const edited = await articleService.update(row.id, patch, 'editorial-review');
    expect(edited.slug).toBe(live.slug);
    expect(edited.firstPublishedAt).toBe(live.firstPublishedAt);
    expect(edited.publishedAt).toBe(live.publishedAt);
    expect(edited.corrections).toHaveLength(2);
    expect(edited.corrections?.[0]).toEqual(prior);
    expect(edited.corrections?.[1]?.text).toBe(row.correction ?? note);
    expect(edited.body).toBe(row.correction === null ? 'Texto.' : row.patch.body);
    if (patch.heroImage === null) {
      expect(edited.heroImage).toBeUndefined();
      expect(edited.seo.ogImage).toBeUndefined();
    } else expect(edited.heroImage).toEqual(heroImage);
    // A second operator using the same plan loses the optimistic lock.
    await expect(articleService.update(row.id, patch)).rejects.toThrow('article changed');
    const history = await articleService.listRevisions(row.id);
    expect(history).toHaveLength(1);
    const [revision] = history;
    if (!revision) throw new Error('Missing original revision');
    expect(revision.actor).toBe('editorial-review');
    expect((await articleService.getRevision(row.id, revision.id)).snapshot.body).toBe(body);
  }
});
