import {
  CategorySchema,
  LanguageSchema,
  PaginatedPublicArticlesSchema,
  PublicArticleSchema,
  type Category,
  type Language,
  type PaginatedPublicArticles,
  type PublicArticle,
} from '@gwj/shared-types';

export const ARTICLE_DATA_ELEMENT_ID = 'gwj-article';
export const HOME_LIST_SIZE = 50;
export const PAGED_LIST_SIZE = 20;
const LIST_ELEMENT_ID = 'gwj-list';
// Unusually large pages still get the regular client fetch. Do not put an
// unbounded copy of the public listing API response in the page.
const MAX_LIST_BYTES = 512 * 1024;

/** Escape the raw text of the script so even a quoted </script> cannot close it. */
function dataScript(id: string, data: unknown, limit?: number): string {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  if (limit && new TextEncoder().encode(json).length > limit) return '';
  return `<script type="application/json" id="${id}">${json}</script>`;
}

function readData(doc: Document, id: string): unknown {
  const text = doc.getElementById(id)?.textContent;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Malformed embedded data just means the app fetches the content itself.
    return null;
  }
}

export function articleDataScript(article: PublicArticle): string {
  return dataScript(ARTICLE_DATA_ELEMENT_ID, article);
}

export function readServerArticle(doc: Document): PublicArticle | null {
  const parsed = PublicArticleSchema.safeParse(readData(doc, ARTICLE_DATA_ELEMENT_ID));
  return parsed.success && parsed.data.status === 'published' ? parsed.data : null;
}

/** The first page only, under the same filters as the matching reader query. */
export type ReaderList =
  | { kind: 'home'; lang: Language }
  | { kind: 'category'; lang: Language; category: Category }
  | { kind: 'tag'; lang: Language; tag: string };

export function listDataScript(list: ReaderList, page: PaginatedPublicArticles): string {
  return dataScript(LIST_ELEMENT_ID, { ...list, page }, MAX_LIST_BYTES);
}

/** Never use an arbitrary key from an HTML payload to populate the query cache. */
export function readServerList(doc: Document) {
  const raw = readData(doc, LIST_ELEMENT_ID);
  if (!raw || typeof raw !== 'object' || !('page' in raw) || !('kind' in raw) || !('lang' in raw))
    return null;
  const language = LanguageSchema.safeParse(raw.lang);
  const parsed = PaginatedPublicArticlesSchema.safeParse(raw.page);
  if (!language.success || !parsed.success) return null;
  const lang = language.data;
  const page = parsed.data;
  if (
    page.pagination.page !== 1 ||
    !page.data.length ||
    page.data.some((story) => story.language !== lang || story.status !== 'published')
  )
    return null;
  if (raw.kind === 'home') return { key: ['articles', 'home', lang] as const, data: page };
  const data = { pages: [page], pageParams: [1] };
  if (raw.kind === 'category' && 'category' in raw) {
    const category = CategorySchema.safeParse(raw.category);
    if (category.success && page.data.every((story) => story.category === category.data))
      return { key: ['articles', 'category', category.data, lang] as const, data };
  }
  if (raw.kind === 'tag' && 'tag' in raw) {
    const tag = raw.tag;
    if (typeof tag === 'string' && tag && page.data.every((story) => story.tags.includes(tag)))
      return { key: ['articles', 'tag', tag, lang] as const, data };
  }
  return null;
}
