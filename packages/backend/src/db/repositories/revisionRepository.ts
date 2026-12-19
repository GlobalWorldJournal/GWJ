import { and, desc, eq } from 'drizzle-orm';
import type { ArticleRevision, ArticleRevisionSummary, ArticleSnapshot } from '@gwj/shared-types';
import { getDb } from '../client';
import { articles, type ArticleRow } from '../schema/articles';
import { StoryChangesSchema } from '@gwj/shared-types';
import { articleRevisions } from '../schema/articleRevisions';
import type { Executor } from './articleRepository';

/** How many revisions a history listing returns (newest first). */
const REVISION_LIST_LIMIT = 100;

/** The editable state of an article row, as a revision stores it. */
export function snapshotOf(row: ArticleRow): ArticleSnapshot {
  return {
    slug: row.slug,
    title: row.title,
    deck: row.deck,
    kicker: row.kicker,
    category: row.category,
    language: row.language,
    author: row.author,
    body: row.body,
    heroImage: row.heroImage,
    status: row.status,
    featured: row.featured,
    tags: row.tags,
    seo: row.seo,
  };
}

export async function insertRevision(
  executor: Executor,
  articleId: string,
  snapshot: ArticleSnapshot,
  actor: string,
): Promise<void> {
  await executor.insert(articleRevisions).values({ articleId, snapshot, actor });
}

export async function listRevisions(articleId: string): Promise<ArticleRevisionSummary[]> {
  const rows = await getDb()
    .select()
    .from(articleRevisions)
    .where(eq(articleRevisions.articleId, articleId))
    .orderBy(desc(articleRevisions.createdAt), desc(articleRevisions.id))
    .limit(REVISION_LIST_LIMIT);
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor,
    title: row.snapshot.title,
    status: row.snapshot.status,
  }));
}

export async function findRevision(
  articleId: string,
  revisionId: number,
): Promise<ArticleRevision | null> {
  const [row] = await getDb()
    .select()
    .from(articleRevisions)
    .where(and(eq(articleRevisions.articleId, articleId), eq(articleRevisions.id, revisionId)))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    articleId: row.articleId,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor,
    title: row.snapshot.title,
    status: row.snapshot.status,
    snapshot: row.snapshot,
  };
}

/** Read recent public edits on demand. A revision contains the PREVIOUS
 * state. Compare adjacent states in commit order under one read snapshot,
 * skipping any transition involving a draft or another edition. */
export async function storyChanges(slug: string) {
  return getDb().transaction(
    async (tx) => {
      const [story] = await tx
        .select({
          id: articles.id,
          language: articles.language,
          title: articles.title,
          deck: articles.deck,
          kicker: articles.kicker,
          body: articles.body,
          heroImage: articles.heroImage,
          status: articles.status,
        })
        .from(articles)
        .where(and(eq(articles.slug, slug), eq(articles.status, 'published')))
        .limit(1);
      if (!story) return null;
      const rows = await tx
        .select({ before: articleRevisions.snapshot, at: articleRevisions.createdAt })
        .from(articleRevisions)
        .where(eq(articleRevisions.articleId, story.id))
        .orderBy(desc(articleRevisions.id))
        .limit(REVISION_LIST_LIMIT);
      const data = rows.flatMap(({ before, at }, i) => {
        const after = rows[i - 1]?.before ?? story;
        if (
          before.status !== 'published' ||
          after.status !== 'published' ||
          before.language !== story.language ||
          after.language !== story.language
        )
          return [];
        const fields: string[] = [];
        if (
          before.title !== after.title ||
          before.deck !== after.deck ||
          before.kicker !== after.kicker
        )
          fields.push('headline');
        if (before.body !== after.body) fields.push('body');
        if (
          before.heroImage?.url !== after.heroImage?.url ||
          before.heroImage?.caption !== after.heroImage?.caption ||
          before.heroImage?.alt !== after.heroImage?.alt
        )
          fields.push('photo');
        return fields.length ? [{ at: at.toISOString(), fields }] : [];
      });
      return StoryChangesSchema.parse({ data });
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
