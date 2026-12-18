import { and, count, desc, eq, gt, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  SUPPORTED_LANGUAGES,
  findWriterByName,
  storedAuthorsForStory,
  type Article,
  type HeroImage,
  type Language,
  type Seo,
  type TranslationRef,
} from '@gwj/shared-types';
import { getDb, type Database } from '../client';
import {
  ARTICLE_COLUMNS,
  articles,
  TEXT_SEARCH_CONFIG,
  type ArticleRow,
  type NewArticleRow,
} from '../schema/articles';
import { articleSlugHistory } from '../schema/articleSlugHistory';

/** A transaction handle or the pool — every function here accepts either. */
export type Executor = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;

/** A query is parsed with the configuration its target rows were stemmed with. */
function queryTsConfig(language: Language): SQL {
  return sql.raw(`'${TEXT_SEARCH_CONFIG[language]}'::regconfig`);
}

/** Map a row to the public DTO. Absent optional values are OMITTED, as before. */
export function rowToArticle(row: ArticleRow): Article {
  const hero = row.heroImage;
  const heroImage: HeroImage | undefined = hero
    ? {
        url: hero.url,
        caption: hero.caption,
        alt: hero.alt ?? '',
        // Server-recorded size and srcset renditions (see mediaService).
        ...(hero.width ? { width: hero.width } : {}),
        ...(hero.height ? { height: hero.height } : {}),
        ...(hero.variants?.length ? { variants: hero.variants } : {}),
      }
    : undefined;
  const seo: Seo = {
    metaTitle: row.seo.metaTitle,
    metaDescription: row.seo.metaDescription,
    ogImage: row.seo.ogImage,
  };

  return {
    id: row.id,
    slug: row.slug,
    translationGroupId: row.translationGroupId,
    title: row.title,
    deck: row.deck ?? undefined,
    kicker: row.kicker ?? undefined,
    category: row.category,
    language: row.language,
    author: row.author,
    body: row.body,
    heroImage,
    status: row.status,
    featured: row.featured,
    tags: row.tags,
    seo,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    firstPublishedAt: row.firstPublishedAt ? row.firstPublishedAt.toISOString() : null,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    corrections: row.corrections,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * A parsed search string. Its semantics are deliberately broader than Postgres'
 * default AND:
 *
 * - bare terms are OR-ed (any term matches),
 * - a `"quoted phrase"` must match; with any phrase present, only documents that
 *   include the phrase match, and bare terms only affect ranking,
 * - a `-term` excludes documents containing it,
 * - a search made only of exclusions (or of stop words) matches NOTHING.
 */
export interface ParsedSearch {
  terms: string[];
  phrases: string[];
  excluded: string[];
}

/** Split on anything that is not a letter or digit: those are the term delimiters. */
function words(text: string): string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);
}

export function parseSearch(q: string): ParsedSearch {
  const phrases: string[] = [];
  const rest = q.replace(/"([^"]*)"/g, (_match, phrase: string) => {
    if (words(phrase).length > 0) phrases.push(phrase);
    return ' ';
  });
  const terms: string[] = [];
  const excluded: string[] = [];
  for (const token of rest.split(/\s+/)) {
    if (token.startsWith('-')) excluded.push(...words(token.slice(1)));
    else terms.push(...words(token));
  }
  return { terms, phrases, excluded };
}

function combine(parts: SQL[], operator: '||' | '&&'): SQL | null {
  if (parts.length === 0) return null;
  return sql`(${sql.join(parts, sql.raw(` ${operator} `))})`;
}

/**
 * The filter and ranking tsqueries for a search over ONE edition's rows, parsed
 * with that edition's configuration, or null when nothing can match.
 */
function editionSearch(q: string, config: SQL): { filter: SQL; rank: SQL } | null {
  const parsed = parseSearch(q);
  const termQueries = parsed.terms.map((t) => sql`plainto_tsquery(${config}, ${t})`);
  const phraseQueries = parsed.phrases.map((p) => sql`phraseto_tsquery(${config}, ${p})`);
  const positive =
    phraseQueries.length > 0 ? combine(phraseQueries, '&&') : combine(termQueries, '||');
  if (!positive) return null;
  const excluded = combine(
    parsed.excluded.map((t) => sql`!!plainto_tsquery(${config}, ${t})`),
    '&&',
  );
  const rank = combine([...termQueries, ...phraseQueries], '||') ?? positive;
  // `numnode(positive) > 0` keeps an all-stop-word positive side from collapsing
  // to "match everything not excluded" — `'' && !!'x'` is `!'x'` in Postgres.
  const filter = sql`(numnode(${positive}) > 0 and ${articles.searchVector} @@ (${
    excluded ? sql`${positive} && ${excluded}` : positive
  }))`;
  return { filter, rank };
}

/**
 * A search across the requested edition — or, with none, across every edition,
 * each branch parsing the query in its own language so stemming matches (an
 * inflected Spanish word finds the Spanish article). Each branch is a constant
 * tsquery against its own rows, so the GIN index serves every branch.
 */
function searchQueries(q: string, language?: Language): { filter: SQL; rank: SQL } | null {
  const branches = (language ? [language] : SUPPORTED_LANGUAGES).flatMap((edition) => {
    const search = editionSearch(q, queryTsConfig(edition));
    return search ? [{ edition, search }] : [];
  });
  if (branches.length === 0) return null;
  const filter = sql`(${sql.join(
    branches.map(
      ({ edition, search }) => sql`(${articles.language} = ${edition} and ${search.filter})`,
    ),
    sql` or `,
  )})`;
  const rank = sql`(case ${articles.language} ${sql.join(
    branches.map(
      ({ edition, search }) =>
        sql`when ${edition} then ts_rank(${articles.searchVector}, ${search.rank})`,
    ),
    sql` `,
  )} else 0 end)`;
  return { filter, rank };
}

export interface ArticleFilter {
  status?: Article['status'];
  category?: Article['category'];
  language?: Article['language'];
  featuredOnly?: boolean;
  /** Exact stored author, including for federated writer outboxes. */
  author?: string;
  /** Public profile filters match the visible byline in each section and edition. */
  byline?: string;
  /** Articles carrying this exact tag. */
  tag?: string;
  /** Newest first instead of the editorial (featured) order. */
  latestFirst?: boolean;
  /** Free-text search over headline, deck and body. */
  q?: string;
}

export interface ArticlePage {
  rows: ArticleRow[];
  total: number;
}

/**
 * One page of articles plus the total. With `q`, ordered by relevance then
 * newest; otherwise by featured weight, newest publication, newest creation.
 * `published_at` sorts NULLS LAST, so never-published rows follow every dated
 * one; an `id` tie-break makes pagination deterministic.
 *
 * A search counts its matches in the same statement (`count(*) over ()`): the
 * relevance order already has to rank every match before the page is cut, so
 * the count costs nothing extra, where a separate `count(*)` ran the whole
 * full-text match a second time (on production 25 ms a search, a third of the
 * database's time). A page past the last match carries no row to read the
 * total from, so only then is it counted on its own.
 */
export async function listArticles(
  filter: ArticleFilter,
  page: number,
  limit: number,
): Promise<ArticlePage> {
  const listing = listingQuery(filter);
  if (!listing) return { rows: [], total: 0 };
  const { where, order, searched } = listing;
  const db = getDb();

  const countAll = async (): Promise<number> => {
    const [row] = await db.select({ total: count() }).from(articles).where(where);
    return row?.total ?? 0;
  };

  if (searched) {
    const ranked = await db
      .select({ ...ARTICLE_COLUMNS, total: sql<number>`count(*) over ()`.mapWith(Number) })
      .from(articles)
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset((page - 1) * limit);
    const first = ranked[0];
    if (!first) return { rows: [], total: page > 1 ? await countAll() : 0 };
    return { rows: ranked.map(({ total: _total, ...row }) => row), total: first.total };
  }

  const [rows, total] = await Promise.all([
    db
      .select(ARTICLE_COLUMNS)
      .from(articles)
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset((page - 1) * limit),
    countAll(),
  ]);
  return { rows, total };
}

// Invert the reader byline before counting or paging, including old rows
// assigned outside a writer's current beat. A name from a different edition
// must never open the local writer's profile.
function matchesByline(name: string, category?: Article['category'], language?: Language) {
  const writer = findWriterByName(name);
  if (!writer) return eq(articles.author, name);
  const beats = category ? [category] : writer.beats;
  const editions = language ? [language] : SUPPORTED_LANGUAGES;
  const matches: SQL[] = [];
  for (const beat of beats) {
    for (const edition of editions) {
      const names = storedAuthorsForStory(name, beat, edition);
      if (!names.length) continue;
      const match = and(
        category ? undefined : eq(articles.category, beat),
        language ? undefined : eq(articles.language, edition),
        inArray(articles.author, names),
      );
      if (match) matches.push(match);
    }
  }
  return or(...matches);
}

/**
 * A listing's WHERE and its complete ORDER BY (ending on the `id` tie-break),
 * or null when the filters can match nothing. Shared by {@link listArticles} and
 * the test that holds its results equal to the plain two-query form.
 */
export function listingQuery(
  filter: ArticleFilter,
): { where: SQL | undefined; order: SQL[]; searched: boolean } | null {
  const conditions: SQL[] = [];
  if (filter.status) conditions.push(eq(articles.status, filter.status));
  if (filter.category) conditions.push(eq(articles.category, filter.category));
  if (filter.language) conditions.push(eq(articles.language, filter.language));
  if (filter.featuredOnly) conditions.push(gt(articles.featured, 0));
  if (filter.author !== undefined) conditions.push(eq(articles.author, filter.author));
  if (filter.byline !== undefined) {
    const byline = matchesByline(filter.byline, filter.category, filter.language);
    if (!byline) return null;
    conditions.push(byline);
  }
  if (filter.tag !== undefined)
    conditions.push(sql`${articles.tags} @> array[${filter.tag}]::text[]`);

  const search = filter.q ? searchQueries(filter.q, filter.language) : null;
  if (filter.q && !search) return null;
  if (search) conditions.push(search.filter);

  const order: SQL[] = search
    ? [sql`${search.rank} desc`, sql`${articles.publishedAt} desc nulls last`]
    : filter.latestFirst
      ? [sql`${articles.publishedAt} desc nulls last`, desc(articles.createdAt)]
      : [
          desc(articles.featured),
          sql`${articles.publishedAt} desc nulls last`,
          desc(articles.createdAt),
        ];
  return { where: and(...conditions), order: [...order, desc(articles.id)], searched: !!search };
}

export async function countArticles(
  filter: Pick<ArticleFilter, 'status' | 'language' | 'author'>,
): Promise<number> {
  const conditions: SQL[] = [];
  if (filter.status) conditions.push(eq(articles.status, filter.status));
  if (filter.language) conditions.push(eq(articles.language, filter.language));
  if (filter.author !== undefined) conditions.push(eq(articles.author, filter.author));
  const [row] = await getDb()
    .select({ total: count() })
    .from(articles)
    .where(and(...conditions));
  return row?.total ?? 0;
}

export async function findArticleBySlug(
  slug: string,
  publishedOnly: boolean,
): Promise<ArticleRow | null> {
  const where = publishedOnly
    ? and(eq(articles.slug, slug), eq(articles.status, 'published'))
    : eq(articles.slug, slug);
  const [row] = await getDb().select(ARTICLE_COLUMNS).from(articles).where(where).limit(1);
  return row ?? null;
}

/** Load one article, row-locked when `tx` is a transaction (serializes concurrent edits). */
export async function findArticleByIdForUpdate(
  tx: Executor,
  id: string,
): Promise<ArticleRow | null> {
  const [row] = await tx
    .select(ARTICLE_COLUMNS)
    .from(articles)
    .where(eq(articles.id, id))
    .limit(1)
    .for('update');
  return row ?? null;
}

export async function findArticleById(
  id: string,
  executor: Executor = getDb(),
): Promise<ArticleRow | null> {
  const [row] = await executor
    .select(ARTICLE_COLUMNS)
    .from(articles)
    .where(eq(articles.id, id))
    .limit(1);
  return row ?? null;
}

/** Whether `slug` is held by any article other than `excludeId`. */
/**
 * Whether `slug` is unavailable to the article `excludeId` (or to a new one): held
 * by ANOTHER article's current slug, or reserved as another article's old slug —
 * claiming that would shadow its redirect. An article may reclaim its own old slug.
 */
export async function isSlugTaken(
  executor: Executor,
  slug: string,
  excludeId?: string,
): Promise<boolean> {
  const where = excludeId
    ? and(eq(articles.slug, slug), ne(articles.id, excludeId))
    : eq(articles.slug, slug);
  const [row] = await executor.select({ id: articles.id }).from(articles).where(where).limit(1);
  if (row) return true;
  const historyWhere = excludeId
    ? and(eq(articleSlugHistory.slug, slug), ne(articleSlugHistory.articleId, excludeId))
    : eq(articleSlugHistory.slug, slug);
  const [reserved] = await executor
    .select({ slug: articleSlugHistory.slug })
    .from(articleSlugHistory)
    .where(historyWhere)
    .limit(1);
  return reserved !== undefined;
}

/**
 * Record a slug change: the old slug now redirects to the article, and the new
 * slug leaves the history if the article is reclaiming one of its own old slugs.
 */
export async function recordSlugChange(
  executor: Executor,
  articleId: string,
  oldSlug: string,
  newSlug: string,
): Promise<void> {
  await executor
    .delete(articleSlugHistory)
    .where(and(eq(articleSlugHistory.slug, newSlug), eq(articleSlugHistory.articleId, articleId)));
  await executor
    .insert(articleSlugHistory)
    .values({ slug: oldSlug, articleId })
    .onConflictDoUpdate({
      target: articleSlugHistory.slug,
      set: { articleId, createdAt: new Date() },
    });
}

/**
 * The OTHER language editions in a story's translation group, by language.
 * `publishedOnly` restricts them to what readers may see.
 */
export async function findTranslations(
  executor: Executor,
  groupId: string,
  excludeId: string,
  publishedOnly: boolean,
): Promise<TranslationRef[]> {
  const conditions = [eq(articles.translationGroupId, groupId), ne(articles.id, excludeId)];
  if (publishedOnly) conditions.push(eq(articles.status, 'published'));
  return executor
    .select({
      id: articles.id,
      language: articles.language,
      slug: articles.slug,
      status: articles.status,
    })
    .from(articles)
    .where(and(...conditions))
    .orderBy(articles.language);
}

/** Ids of drafts whose scheduled time has come, oldest schedule first. */
export async function findDueScheduledIds(now: Date): Promise<string[]> {
  const rows = await getDb()
    .select({ id: articles.id })
    .from(articles)
    .where(and(eq(articles.status, 'draft'), lte(articles.scheduledAt, now)))
    .orderBy(articles.scheduledAt);
  return rows.map((row) => row.id);
}

/** The CURRENT slug of the published article that once used `oldSlug`, if any. */
export async function findRedirectSlug(oldSlug: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ slug: articles.slug })
    .from(articleSlugHistory)
    .innerJoin(articles, eq(articles.id, articleSlugHistory.articleId))
    .where(and(eq(articleSlugHistory.slug, oldSlug), eq(articles.status, 'published')))
    .limit(1);
  return row?.slug ?? null;
}

export async function insertArticle(
  executor: Executor,
  values: NewArticleRow,
): Promise<ArticleRow> {
  const [row] = await executor.insert(articles).values(values).returning(ARTICLE_COLUMNS);
  if (!row) throw new Error('insert into articles returned no row');
  return row;
}

/** Apply a column patch. The caller passes ONLY changed columns (never an `undefined` value). */
export async function updateArticle(
  executor: Executor,
  id: string,
  changes: Partial<NewArticleRow>,
): Promise<ArticleRow> {
  const [row] = await executor
    .update(articles)
    .set(changes)
    .where(eq(articles.id, id))
    .returning(ARTICLE_COLUMNS);
  if (!row) throw new Error(`update of article ${id} matched no row`);
  return row;
}

export async function deleteArticle(id: string, executor: Executor = getDb()): Promise<boolean> {
  const rows = await executor
    .delete(articles)
    .where(eq(articles.id, id))
    .returning({ id: articles.id });
  return rows.length > 0;
}

/**
 * Record a hero image's size and renditions on every article showing it — a
 * technical fill-in (the image backfill), not an edit: the picture itself is
 * unchanged, so neither `updated_at`, the history nor distribution are touched.
 * Returns the ids of the articles updated.
 */
export async function setHeroImageMetadata(
  url: string,
  metadata: Pick<HeroImage, 'width' | 'height' | 'variants'>,
): Promise<string[]> {
  const rows = await getDb()
    .update(articles)
    .set({ heroImage: sql`${articles.heroImage} || ${JSON.stringify(metadata)}::jsonb` })
    .where(sql`${articles.heroImage}->>'url' = ${url}`)
    .returning({ id: articles.id });
  return rows.map((row) => row.id);
}

/** The distinct hero image URLs that have no recorded renditions yet. */
export async function findHeroImagesWithoutMetadata(): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ url: sql<string>`${articles.heroImage}->>'url'` })
    .from(articles)
    .where(sql`${articles.heroImage} is not null and not (${articles.heroImage} ? 'width')`);
  return rows.map((row) => row.url);
}
