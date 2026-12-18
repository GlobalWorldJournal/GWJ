// Cloudflare Pages Advanced-Mode worker, bundled to dist/_worker.js at build time.
// For crawler-facing routes it fetches the backend API and injects per-page
// <title>, meta description, Open Graph, Twitter card and JSON-LD into the SPA
// shell. It also generates /sitemap.xml and /feed.xml. Unknown reader URLs
// keep the SPA shell for readers and return a real 404 for crawlers.
//
// Editions are PATH-BASED: English is the canonical root (no prefix), Spanish
// lives under /es, French under /fr. The edition is read from the leading path
// segment, which is stripped before route matching. Article URLs are bound to
// the article's own language (a single-language document), so an article under
// the wrong prefix 301-redirects to its canonical URL.
import {
  authorSlug,
  CATEGORIES,
  categorySlug,
  DEFAULT_LANGUAGE,
  isLanguage,
  localePrefix,
  PaginatedPublicArticlesSchema,
  PublicArticleSchema,
  SLUG_PATTERN,
  SUPPORTED_LANGUAGES,
  writersForEdition,
  type Category,
  type Language,
  type PaginatedPublicArticles,
  type PublicArticle,
} from '@gwj/shared-types';
import { categoryLabel, translate } from '../lib/dictionary';
import { indexEditions, profileWriter } from '../lib/authorProfiles';
import type { StoryLink } from '../lib/relatedReading';
import { articlesForEdition } from '../lib/readerEdition';
import {
  articleDataScript,
  HOME_LIST_SIZE,
  listDataScript,
  PAGED_LIST_SIZE,
  type ReaderList,
} from '../lib/serverData';
import { articleContentHtml, listContentHtml, renditionAttributes } from './readerHtml';
import { API_CACHE_TTL_SECONDS, fetchJson, type ApiResult } from './edgeCache';
import {
  articleExtraMeta,
  breadcrumbJsonLd,
  DEFAULT_ROBOTS,
  DEFAULT_SITE_URL,
  editionUrl,
  newsArticleJsonLd,
  organizationJsonLd,
  shareImage,
  socialMeta,
  UNINDEXED_STATIC_PATHS,
  websiteJsonLd,
  type JsonLd,
  type SocialMetaOptions,
} from './seo';
import {
  articleDescription,
  articleMeta,
  authorMeta,
  categoryMeta,
  homeMeta,
  notFoundMeta,
  searchMeta,
  SITE_NAME,
  staticMeta,
  type PageMeta,
  tagMeta,
} from '../lib/pageMeta';
import { escapeHtml } from './markdown';
import { subscribeWithGoogleTags } from './subscribeWithGoogle';
import { IMAGE_SIZES, responsiveImage, type ResponsiveImageProps } from '../lib/responsiveImage';

/** The API's page size limit: one article sitemap file per API page. */
const API_PAGE_SIZE = 50;
/** Google News only wants articles published in the last two days... */
const NEWS_WINDOW_MS = 48 * 60 * 60 * 1000;
/** ...and at most 1,000 of them per news sitemap. */
const NEWS_MAX_PAGES = 1000 / API_PAGE_SIZE;
const CATEGORY_SLUGS: readonly string[] = CATEGORIES.map(categorySlug);
const PREFIXED_LANGUAGES: readonly Language[] = SUPPORTED_LANGUAGES.filter(
  (language) => language !== DEFAULT_LANGUAGE,
);

/** Cloudflare Pages bindings: runtime variables plus the static-asset server. */
export interface Env {
  API_BASE_URL?: string;
  SITE_URL?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface Config {
  apiBaseUrl: string;
  siteUrl: string;
}

/**
 * Split a pathname into its edition and the edition-relative remainder.
 * `/es/article/x` → { lang: 'es', rest: '/article/x' }; `/world` → { lang: 'en',
 * rest: '/world' }; `/es` → { lang: 'es', rest: '/' }.
 */
function splitLang(pathname: string): { lang: Language; rest: string } {
  const first = pathname.split('/')[1]?.toLowerCase() ?? '';
  const prefixed = PREFIXED_LANGUAGES.find((language) => language === first);
  if (prefixed) {
    return { lang: prefixed, rest: pathname.slice(`/${first}`.length) || '/' };
  }
  return { lang: DEFAULT_LANGUAGE, rest: pathname };
}

/** Only offer a writer’s profile in editions that publish under that name. */
function indexHreflangLinks(siteUrl: string, relPath: string, current: Language): string {
  const editions = indexEditions(relPath);
  const fallback = editions.includes(DEFAULT_LANGUAGE) ? DEFAULT_LANGUAGE : current;
  const alternate = (lang: Language) => escapeHtml(editionUrl(siteUrl, lang, relPath));
  const links = editions.map(
    (lang) => `<link rel="alternate" hreflang="${lang}" href="${alternate(lang)}" />`,
  );
  links.push(`<link rel="alternate" hreflang="x-default" href="${alternate(fallback)}" />`);
  return links.join('\n    ');
}

/**
 * hreflang alternates for an ARTICLE page: the article itself plus every
 * PUBLISHED edition of the same story (linked translations), each at its own
 * canonical URL. x-default is the English edition when the story has one,
 * otherwise the article itself. An untranslated story declares only itself.
 */
function articleHreflangLinks(siteUrl: string, article: PublicArticle): string {
  const editions = [
    { language: article.language, slug: article.slug },
    ...(article.translations ?? [])
      .filter((t) => t.status === 'published')
      .map((t) => ({ language: t.language, slug: t.slug })),
  ];
  const url = (e: { language: Language; slug: string }) =>
    editionUrl(siteUrl, e.language, `/article/${e.slug}`);
  const fallback = editions.find((e) => e.language === DEFAULT_LANGUAGE) ?? editions[0];
  const links = editions.map(
    (e) => `<link rel="alternate" hreflang="${e.language}" href="${escapeHtml(url(e))}" />`,
  );
  if (fallback) {
    links.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(url(fallback))}" />`);
  }
  return links.join('\n    ');
}

/** Error pages have no known translations. */
function selfHreflangLinks(url: string, lang: Language): string {
  return [
    `<link rel="alternate" hreflang="${lang}" href="${escapeHtml(url)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(url)}" />`,
  ].join('\n    ');
}

function getConfig(env: Env): Config {
  const apiBaseUrl = (env.API_BASE_URL ?? '').replace(/\/$/, '');
  const siteUrl = (env.SITE_URL || DEFAULT_SITE_URL).replace(/\/$/, '');
  return { apiBaseUrl, siteUrl };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function fetchArticle(
  config: Config,
  slug: string,
  signal: AbortSignal,
): Promise<ApiResult<PublicArticle>> {
  if (!config.apiBaseUrl) return { status: 503 };
  return fetchJson(
    `${config.apiBaseUrl}/api/articles/${encodeURIComponent(slug)}`,
    signal,
    PublicArticleSchema,
  );
}

interface ArticlePageQuery {
  page: number;
  language?: Language;
}

/** One page of published articles, newest first; null if the API is unavailable. */
async function fetchLatestPage(
  config: Config,
  signal: AbortSignal,
  { page, language }: ArticlePageQuery,
): Promise<PaginatedPublicArticles | null> {
  if (!config.apiBaseUrl) return null;
  const params = new URLSearchParams({
    sort: 'latest',
    limit: String(API_PAGE_SIZE),
    page: String(page),
  });
  if (language) params.set('language', language);
  const result = await fetchJson(
    `${config.apiBaseUrl}/api/articles?${params.toString()}`,
    signal,
    PaginatedPublicArticlesSchema,
  );
  return result.status === 200 ? result.data : null;
}

interface MetaTagOptions extends SocialMetaOptions {
  jsonLd: JsonLd | JsonLd[];
  extraMeta?: { property: string; content: string }[];
  hreflang: string;
  /** The image the page paints first (the article hero), fetched with the HTML. */
  preloadImage?: ResponsiveImageProps;
  /** `<meta name="robots">`; every page allows large image previews by default. */
  robots?: string;
}

function buildMetaTags(options: MetaTagOptions): string {
  const { title, description, url, jsonLd, hreflang } = options;
  const tags = [`<title>${escapeHtml(title)}</title>`];
  if (options.preloadImage) {
    const { src } = options.preloadImage;
    const responsive = renditionAttributes(options.preloadImage, 'image');
    tags.push(
      `<link rel="preload" as="image" fetchpriority="high" href="${escapeHtml(src)}"${responsive} />`,
    );
  }
  tags.push(
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta name="robots" content="${escapeHtml(options.robots ?? DEFAULT_ROBOTS)}" />`,
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    hreflang,
  );
  for (const { attribute, key, content } of socialMeta(options)) {
    tags.push(`<meta ${attribute}="${escapeHtml(key)}" content="${escapeHtml(content)}" />`);
  }
  for (const meta of options.extraMeta ?? []) {
    tags.push(
      `<meta property="${escapeHtml(meta.property)}" content="${escapeHtml(meta.content)}" />`,
    );
  }
  for (const block of Array.isArray(jsonLd) ? jsonLd : [jsonLd]) {
    tags.push(
      `<script type="application/ld+json" data-gwj-jsonld>${JSON.stringify(block).replace(/</g, '\\u003c')}</script>`,
    );
  }
  return tags.filter(Boolean).join('\n    ');
}

// Replace the shell's <title> and inject our SEO tags before </head>.
function injectHead(html: string, metaTags: string, lang: Language): string {
  // Reflect the edition on the root element so crawlers without JS see the
  // correct language.
  let output = html.replace(/<html lang="[^"]*"/i, `<html lang="${lang}"`);
  output = output.replace(/<title>[\s\S]*?<\/title>/i, '');
  output = output.replace('href="/feed.xml"', `href="${localePrefix(lang)}/feed.xml"`);
  // Drop the static default description so we don't emit two.
  output = output.replace(/<meta\s+name=["']description["'][^>]*>/i, '');
  if (output.includes('</head>')) {
    return output.replace('</head>', () => `    ${metaTags}\n  </head>`);
  }
  return output;
}

/**
 * Put server-rendered content inside #root (React replaces it on mount) and
 * the article data before </body> (the app reads it instead of refetching).
 */
function injectRoot(html: string, contentHtml: string, dataScript: string): string {
  return html
    .replace(/<div id="root">\s*<\/div>/i, () => `<div id="root">${contentHtml}</div>`)
    .replace('</body>', () => `${dataScript}\n</body>`);
}

async function getShell(env: Env, request: Request): Promise<Response> {
  // Fetch the SPA shell from the static-asset server. Request "/" (NOT
  // "/index.html") — Cloudflare Pages 308-redirects /index.html → / , and
  // env.ASSETS.fetch does not follow that redirect, which would yield an empty
  // body. "/" is served as index.html with 200. ASSETS never re-invokes this
  // worker, so there is no loop.
  const origin = new URL(request.url).origin;
  // A previous page's conditional headers cannot validate a different article.
  return env.ASSETS.fetch(new Request(`${origin}/`, { signal: request.signal }));
}

/** Keep temporary outages out of shared caches and let crawlers retry the page. */
function unavailable(body: string | null = null, headers = new Headers()): Response {
  headers.set('retry-after', String(API_CACHE_TTL_SECONDS));
  headers.set('cache-control', 'no-store');
  return new Response(body, { status: 503, headers });
}

function withHtmlBody(shellResponse: Response, html: string, status = 200): Response {
  const headers = new Headers(shellResponse.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  // Drop headers that no longer match the rewritten body.
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('location');
  headers.delete('etag');
  headers.delete('last-modified');
  if (status === 503 || !shellResponse.ok) return unavailable(html, headers);
  return new Response(html, { status, headers });
}

async function readerError(
  env: Env,
  request: Request,
  config: Config,
  lang: Language,
  status: 404 | 503,
  shellResponse?: Response,
): Promise<Response> {
  const shell = shellResponse ?? (await getShell(env, request));
  const url = `${config.siteUrl}${new URL(request.url).pathname}`;
  const metaTags = buildMetaTags({
    ...(status === 404
      ? { ...notFoundMeta(lang), robots: 'noindex' }
      : { title: SITE_NAME, description: translate(lang, 'loadingError') }),
    url,
    type: 'website',
    jsonLd: websiteJsonLd(config.siteUrl),
    lang,
    hreflang: selfHreflangLinks(url, lang),
  });
  return withHtmlBody(shell, injectHead(await shell.text(), metaTags, lang), status);
}

/** A 301 permanent redirect to an absolute URL (for legacy/wrong-locale URLs). */
function redirect(location: string): Response {
  return new Response(null, { status: 301, headers: { location } });
}

// Above-the-fold content must never hold the shell hostage to an API or cache
// outage. Fetch the first page alongside the static assets, under a short deadline.
const LIST_TIMEOUT_MS = 1200;

function readerListUrl(config: Config, list: ReaderList) {
  const params = new URLSearchParams({
    sort: 'latest',
    limit: String(list.kind === 'home' ? HOME_LIST_SIZE : PAGED_LIST_SIZE),
    page: '1',
    language: list.lang,
  });
  if (list.kind === 'category') params.set('category', list.category);
  if (list.kind === 'tag') params.set('tag', list.tag);
  return `${config.apiBaseUrl}/api/articles?${params}`;
}

// Reuse the public first page already cached for this edition. Never fetch a
// list from the origin for a story. Validate only link fields, without running
// body transforms or serializing any of the other articles into the page.
const linkSchema = PublicArticleSchema.pick({
  id: true,
  slug: true,
  title: true,
  language: true,
  category: true,
  tags: true,
  publishedAt: true,
  status: true,
});
const MAX_CACHED_PAGE = 512 * 1024;

async function cachedEditionLinks(
  config: Config,
  lang: Language,
  signal: AbortSignal,
): Promise<StoryLink[]> {
  const cache = (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
  if (!cache || signal.aborted) return [];
  try {
    const hit = await cache.match(readerListUrl(config, { kind: 'home', lang }));
    if (!hit?.ok || signal.aborted || Number(hit.headers.get('content-length')) > MAX_CACHED_PAGE)
      return [];
    const text = await hit.text();
    if (signal.aborted || text.length > MAX_CACHED_PAGE) return [];
    const rows: unknown = JSON.parse(text)?.data;
    if (!Array.isArray(rows) || rows.length > HOME_LIST_SIZE) return [];
    const links: StoryLink[] = [];
    for (const row of rows) {
      const parsed = linkSchema.safeParse(row);
      if (parsed.success) links.push(parsed.data);
    }
    return links;
  } catch {
    return [];
  }
}

async function fetchReaderList(config: Config, signal: AbortSignal, list: ReaderList) {
  if (!config.apiBaseUrl || signal.aborted) return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, LIST_TIMEOUT_MS);
  try {
    const result = await Promise.race([
      fetchJson(readerListUrl(config, list), controller.signal, PaginatedPublicArticlesSchema),
      new Promise<null>((resolve) =>
        controller.signal.addEventListener('abort', () => resolve(null), { once: true }),
      ),
    ]);
    if (result?.status !== 200 || result.data.pagination.page !== 1) return null;
    const data = articlesForEdition(result.data.data, list.lang).filter(
      (story) =>
        SLUG_PATTERN.test(story.slug) &&
        (list.kind !== 'category' || story.category === list.category) &&
        (list.kind !== 'tag' || story.tags.includes(list.tag)),
    );
    // Only a successful, genuinely empty upstream result proves a missing tag.
    if (!data.length && (result.data.pagination.total !== 0 || result.data.data.length))
      return null;
    return { data, pagination: result.data.pagination };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

async function renderIndexPage(
  env: Env,
  request: Request,
  meta: Omit<MetaTagOptions, 'hreflang' | 'image' | 'type'>,
  config: Config,
  relPath: string,
  list?: ReaderList,
): Promise<Response> {
  const [shell, page] = await Promise.all([
    getShell(env, request),
    list ? fetchReaderList(config, request.signal, list) : null,
  ]);
  const tagged = list?.kind === 'tag';
  if (tagged && page && !page.data.length)
    return readerError(env, request, config, meta.lang, 404, shell);
  const metaTags = buildMetaTags({
    ...meta,
    image: UNINDEXED_STATIC_PATHS.has(relPath) ? undefined : shareImage(config.siteUrl),
    type: 'website',
    // A tag is exact editorial text and may not exist in the other editions.
    hreflang: tagged
      ? selfHreflangLinks(meta.url, meta.lang)
      : indexHreflangLinks(config.siteUrl, relPath, meta.lang),
  });
  const html = injectHead(await shell.text(), metaTags, meta.lang);
  if (list && page?.data.length) {
    return withHtmlBody(
      shell,
      injectRoot(html, listContentHtml(list, page.data), listDataScript(list, page)),
    );
  }
  // A temporary failure must not permanently drop a valid tag from search.
  // Readers still have the SPA. The 503 and Retry-After let crawlers retry.
  return withHtmlBody(shell, html, tagged ? 503 : 200);
}

function handleHome(env: Env, request: Request, config: Config, lang: Language) {
  return renderIndexPage(
    env,
    request,
    {
      ...homeMeta(lang),
      url: editionUrl(config.siteUrl, lang, '/'),
      jsonLd: [websiteJsonLd(config.siteUrl), organizationJsonLd(config.siteUrl, lang)],
      lang,
    },
    config,
    '/',
    { kind: 'home', lang },
  );
}

async function handleArticle(
  env: Env,
  request: Request,
  config: Config,
  slug: string,
  reqLang: Language,
): Promise<Response> {
  const result = await fetchArticle(config, slug, request.signal);
  if (result.status !== 200) return readerError(env, request, config, reqLang, result.status);
  const article = result.data;
  if (article.status !== 'published') return readerError(env, request, config, reqLang, 404);
  const lang = article.language;
  const canonical = editionUrl(config.siteUrl, lang, `/article/${article.slug}`);

  // An article is a single-language document. If it was requested under the
  // wrong edition prefix (or an old slug the API resolved), 301 to its canonical
  // URL so editions don't fork the same content across multiple indexable URLs.
  if (reqLang !== lang || article.slug !== slug) {
    return redirect(canonical);
  }

  // Give the cache only the time already needed to read the SPA shell. On a
  // miss or slow lookup the browser still builds links from its usual queries.
  const deadline = new AbortController();
  const cached = cachedEditionLinks(config, lang, deadline.signal);
  const shell = await getShell(env, request);
  const html = await shell.text();
  deadline.abort();
  const links = await Promise.race([cached, Promise.resolve([])]);
  const hero = article.heroImage
    ? responsiveImage(article.heroImage, IMAGE_SIZES.articleHero, 1200, 800)
    : undefined;
  const metaTags = buildMetaTags({
    ...articleMeta(article),
    url: canonical,
    image: shareImage(config.siteUrl, article),
    type: 'article',
    jsonLd: [
      newsArticleJsonLd(article, canonical, config.siteUrl),
      breadcrumbJsonLd(article, canonical, config.siteUrl),
    ],
    extraMeta: articleExtraMeta(article),
    lang,
    hreflang: articleHreflangLinks(config.siteUrl, article),
    preloadImage: hero,
  });
  // Readers and crawlers receive the same visible article before React starts.
  return withHtmlBody(
    shell,
    injectRoot(
      injectHead(html, `${metaTags}\n    ${subscribeWithGoogleTags(lang)}`, lang),
      articleContentHtml(article, hero, links),
      articleDataScript(article),
    ),
  );
}

function handleCategory(
  env: Env,
  request: Request,
  config: Config,
  category: Category,
  lang: Language,
) {
  const slug = categorySlug(category);
  return renderIndexPage(
    env,
    request,
    {
      ...categoryMeta(category, lang),
      url: editionUrl(config.siteUrl, lang, `/${slug}`),
      jsonLd: websiteJsonLd(config.siteUrl),
      lang,
    },
    config,
    `/${slug}`,
    { kind: 'category', lang, category },
  );
}

function handleAuthor(env: Env, request: Request, config: Config, slug: string, lang: Language) {
  const writer = profileWriter(slug, lang);
  if (!writer) return readerError(env, request, config, lang, 404);
  return renderIndexPage(
    env,
    request,
    {
      ...authorMeta(writer, lang),
      url: editionUrl(config.siteUrl, lang, `/author/${slug}`),
      jsonLd: websiteJsonLd(config.siteUrl),
      lang,
    },
    config,
    `/author/${slug}`,
  );
}

function handleSearch(env: Env, request: Request, config: Config, lang: Language) {
  return renderIndexPage(
    env,
    request,
    {
      ...searchMeta(lang),
      url: editionUrl(config.siteUrl, lang, '/search'),
      jsonLd: websiteJsonLd(config.siteUrl),
      lang,
      // Result pages are endless query permutations: crawl through, never index.
      robots: 'noindex, follow',
    },
    config,
    '/search',
  );
}

/** A story tag's page: titled in the edition, indexable like any section. */
function handleTag(env: Env, request: Request, config: Config, tag: string, lang: Language) {
  if (!tag.trim() || tag !== tag.trim() || /\p{Cc}/u.test(tag))
    return readerError(env, request, config, lang, 404);
  const relPath = `/tag/${encodeURIComponent(tag)}`;
  return renderIndexPage(
    env,
    request,
    {
      ...tagMeta(tag, lang),
      url: editionUrl(config.siteUrl, lang, relPath),
      jsonLd: websiteJsonLd(config.siteUrl),
      lang,
    },
    config,
    relPath,
    { kind: 'tag', lang, tag },
  );
}

/** A footer/static page (About, Careers, Terms…): its name, in the edition's language. */
function handleStaticPage(
  env: Env,
  request: Request,
  config: Config,
  path: string,
  meta: PageMeta,
  lang: Language,
) {
  return renderIndexPage(
    env,
    request,
    {
      ...meta,
      url: editionUrl(config.siteUrl, lang, path),
      jsonLd: websiteJsonLd(config.siteUrl),
      lang,
      ...(UNINDEXED_STATIC_PATHS.has(path) ? { robots: 'noindex' } : {}),
    },
    config,
    path,
  );
}

interface SitemapUrl {
  loc: string;
  lastmod?: string;
  news?: string;
  image?: string;
}

function xmlResponse(body: string, contentType: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': `${contentType}; charset=utf-8` },
  });
}

function urlset(urls: SitemapUrl[], withNews = false): Response {
  const entries = urls
    .map((u) => {
      const parts = [`<loc>${escapeXml(u.loc)}</loc>`];
      if (u.lastmod) parts.push(`<lastmod>${escapeXml(u.lastmod)}</lastmod>`);
      if (u.image)
        parts.push(`<image:image><image:loc>${escapeXml(u.image)}</image:loc></image:image>`);
      if (u.news) parts.push(u.news);
      return `  <url>${parts.join('')}</url>`;
    })
    .join('\n');
  const newsNs = withNews ? ' xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"' : '';
  const imageNs = urls.some((entry) => entry.image)
    ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'
    : '';
  return xmlResponse(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${newsNs}${imageNs}>\n${entries}\n</urlset>`,
    'application/xml',
  );
}

function articleUrl(config: Config, article: PublicArticle): string {
  return editionUrl(config.siteUrl, article.language, `/article/${article.slug}`);
}

/**
 * /sitemap.xml — the index: the static pages, the Google News sitemap, and one
 * sitemap per page of articles, so EVERY article is listed (not just the latest).
 */
async function handleSitemapIndex(request: Request, config: Config): Promise<Response> {
  const first = await fetchLatestPage(config, request.signal, { page: 1 });
  if (!first) return unavailable();
  const pages = Math.max(1, first.pagination.totalPages);
  const locs = [
    `${config.siteUrl}/sitemap-pages.xml`,
    `${config.siteUrl}/sitemap-news.xml`,
    ...Array.from({ length: pages }, (_, i) => `${config.siteUrl}/sitemap-articles-${i + 1}.xml`),
  ];
  const entries = locs.map((loc) => `  <sitemap><loc>${escapeXml(loc)}</loc></sitemap>`).join('\n');
  return xmlResponse(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>`,
    'application/xml',
  );
}

/** Every edition's home, sections and writer pages. */
function handleSitemapPages(config: Config): Response {
  const urls: SitemapUrl[] = [];
  for (const lang of SUPPORTED_LANGUAGES) {
    urls.push({ loc: editionUrl(config.siteUrl, lang, '/') });
    for (const path of [
      '/about',
      '/contact',
      '/corrections',
      '/newsletters',
      '/subscribe',
      '/rss',
    ]) {
      urls.push({ loc: editionUrl(config.siteUrl, lang, path) });
    }
    for (const slug of CATEGORY_SLUGS)
      urls.push({ loc: editionUrl(config.siteUrl, lang, `/${slug}`) });
    for (const writer of writersForEdition(lang)) {
      urls.push({ loc: editionUrl(config.siteUrl, lang, `/author/${authorSlug(writer.name)}`) });
    }
  }
  return urlset(urls);
}

/** One page of articles (newest first), each under its own edition. */
async function handleSitemapArticles(
  request: Request,
  config: Config,
  page: number,
): Promise<Response> {
  const result = await fetchLatestPage(config, request.signal, { page });
  if (!result) return unavailable();
  return urlset(
    result.data.map((article) => ({
      loc: articleUrl(config, article),
      lastmod: article.updatedAt,
      image: article.heroImage?.url,
    })),
  );
}

/** Google News: only stories published in the last 48 hours, newest first. */
async function handleSitemapNews(request: Request, config: Config): Promise<Response> {
  const cutoff = Date.now() - NEWS_WINDOW_MS;
  const recent: PublicArticle[] = [];
  for (let page = 1; page <= NEWS_MAX_PAGES; page += 1) {
    const result = await fetchLatestPage(config, request.signal, { page });
    if (!result) return unavailable();
    const fresh = result.data.filter((a) => a.publishedAt && Date.parse(a.publishedAt) >= cutoff);
    recent.push(...fresh);
    // Newest first: once a page holds an older story, every later page is older.
    if (fresh.length < result.data.length || page >= result.pagination.totalPages) break;
  }
  return urlset(
    recent.map((a) => ({
      loc: articleUrl(config, a),
      news:
        `<news:news><news:publication><news:name>${escapeXml(SITE_NAME)}</news:name>` +
        `<news:language>${escapeXml(a.language)}</news:language></news:publication>` +
        `<news:publication_date>${escapeXml(a.publishedAt ?? '')}</news:publication_date>` +
        `<news:title>${escapeXml(a.title)}</news:title></news:news>`,
    })),
    true,
  );
}

/** RSS 2.0 for ONE edition, newest first, with the hero image as Media RSS. */
async function handleFeed(request: Request, config: Config, lang: Language): Promise<Response> {
  const result = await fetchLatestPage(config, request.signal, { page: 1, language: lang });
  if (!result) return unavailable();
  const selfUrl = editionUrl(config.siteUrl, lang, '/feed.xml');
  const items = articlesForEdition(result.data, lang)
    .map((a) => {
      const link = articleUrl(config, a);
      const image = a.heroImage?.url;
      return (
        `    <item>\n` +
        `      <title>${escapeXml(a.title)}</title>\n` +
        `      <link>${escapeXml(link)}</link>\n` +
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>\n` +
        `      <dc:creator>${escapeXml(a.author)}</dc:creator>\n` +
        `      <category>${escapeXml(categoryLabel(a.category, a.language))}</category>\n` +
        (a.publishedAt
          ? `      <pubDate>${escapeXml(new Date(a.publishedAt).toUTCString())}</pubDate>\n`
          : '') +
        `      <description>${escapeXml(articleDescription(a))}</description>\n` +
        (image ? `      <media:content url="${escapeXml(image)}" medium="image" />\n` : '') +
        `    </item>`
      );
    })
    .join('\n');
  return xmlResponse(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
      `xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">\n` +
      `  <channel>\n` +
      `    <title>${escapeXml(SITE_NAME)}</title>\n` +
      `    <link>${escapeXml(editionUrl(config.siteUrl, lang, '/'))}</link>\n` +
      `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />\n` +
      `    <description>${escapeXml(translate(lang, 'metaFeedDescription'))}</description>\n` +
      `    <language>${lang}</language>\n` +
      `    <image><url>${escapeXml(config.siteUrl)}/favicon.png</url><title>${escapeXml(SITE_NAME)}</title>` +
      `<link>${escapeXml(editionUrl(config.siteUrl, lang, '/'))}</link><width>64</width><height>64</height></image>\n` +
      `${items}\n  </channel>\n</rss>`,
    'application/rss+xml',
  );
}

/**
 * Back-compat for legacy `?lang=` URLs (the old query-param editions). Returns a
 * redirect target (absolute URL) when a redirect is needed, else null:
 *   ?lang=es / ?lang=fr → 301 to the path-prefixed equivalent (other params kept)
 *   ?lang=en            → 301 stripping the param (English is the bare path)
 */
function legacyLangRedirect(url: URL, config: Config): string | null {
  const legacy = url.searchParams.get('lang');
  if (!legacy || !isLanguage(legacy)) return null;
  const { lang: pathLang, rest } = splitLang(url.pathname);
  // The path's own prefix wins if present; otherwise the legacy ?lang= picks the
  // edition. Either way the stale ?lang= param is dropped.
  const targetLang = pathLang === DEFAULT_LANGUAGE ? legacy : pathLang;
  const params = new URLSearchParams(url.searchParams);
  params.delete('lang');
  const query = params.toString();
  return `${editionUrl(config.siteUrl, targetLang, rest)}${query ? `?${query}` : ''}${url.hash}`;
}

/**
 * ActivityPub / fediverse paths live on the APEX domain (the handle is
 * @user@globalworldjournal.com, so WebFinger and the actor must answer here),
 * but the implementation runs on the API backend. These paths are reverse-
 * proxied VERBATIM to the backend: the path and body must arrive byte-for-byte
 * unchanged so the backend can verify the inbound HTTP Signature's
 * `(request-target)` and `Digest`.
 */
function isActivityPubPath(pathname: string): boolean {
  return (
    pathname === '/.well-known/webfinger' ||
    pathname === '/.well-known/nodeinfo' ||
    pathname === '/nodeinfo/2.1' ||
    pathname === '/inbox' ||
    pathname === '/users' ||
    pathname.startsWith('/users/')
  );
}

async function proxyActivityPub(request: Request, config: Config, url: URL): Promise<Response> {
  if (!config.apiBaseUrl) {
    return new Response('Federation backend not configured', { status: 404 });
  }
  const headers = new Headers(request.headers);
  // The remote server signed the `host` header as the public apex; the backend
  // verifies signatures against its configured FEDIVERSE_DOMAIN. Pass the
  // original host explicitly so the origin can reconstruct apex-absolute URLs.
  headers.set('X-Forwarded-Host', url.host);
  headers.set('X-Forwarded-Proto', 'https');
  const init: RequestInit = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    // Buffer the body so the proxied bytes exactly match what was signed/digested.
    init.body = await request.arrayBuffer();
  }
  return fetch(`${config.apiBaseUrl}${url.pathname}${url.search}`, init);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const config = getConfig(env);

    // Fediverse endpoints (incl. POST /inbox) — proxy before any GET/SPA logic.
    if (isActivityPubPath(pathname)) {
      return proxyActivityPub(request, config, url);
    }

    // A version or language query on a static brand URL must not localize it.
    if (
      (request.method !== 'GET' && request.method !== 'HEAD') ||
      pathname.startsWith('/brand/') ||
      pathname.startsWith('/favicon.')
    ) {
      return env.ASSETS.fetch(request);
    }

    // HEAD probes should see the same status and cache policy as a crawler's GET.
    const response = await readerResponse(request, env, url, config);
    return request.method === 'HEAD' ? new Response(null, response) : response;
  },
};

async function readerResponse(
  request: Request,
  env: Env,
  url: URL,
  config: Config,
): Promise<Response> {
  const { pathname } = url;
  // Legacy ?lang= URLs → 301 to the path-based equivalent (before routing).
  const legacyTarget = legacyLangRedirect(url, config);
  if (legacyTarget) {
    return redirect(legacyTarget);
  }

  if (pathname === '/sitemap.xml') return handleSitemapIndex(request, config);
  if (pathname === '/sitemap-pages.xml') return handleSitemapPages(config);
  if (pathname === '/sitemap-news.xml') return handleSitemapNews(request, config);
  const articleSitemap = /^\/sitemap-articles-(\d+)\.xml$/.exec(pathname)?.[1];
  if (articleSitemap) return handleSitemapArticles(request, config, Number(articleSitemap));

  // Feeds are per edition: /feed.xml (and the legacy /rss.xml) is English.
  const feed = /^(?:\/([a-z]{2}))?\/(?:feed|rss)\.xml$/.exec(pathname);
  if (feed) {
    const feedLang = feed[1] ?? DEFAULT_LANGUAGE;
    if (isLanguage(feedLang)) return handleFeed(request, config, feedLang);
  }

  // Resolve the edition from the leading path segment, then match the route on
  // the edition-relative remainder.
  const { lang, rest } = splitLang(pathname);

  if (rest === '/') {
    return handleHome(env, request, config, lang);
  }

  // Decode each path component once so a tag may contain an encoded slash.
  // Invalid percent encodings should reach the same localized 404 as other bad URLs.
  let segments: string[];
  try {
    segments = rest.slice(1).replace(/\/+$/, '').split('/').map(decodeURIComponent);
  } catch {
    return readerError(env, request, config, lang, 404);
  }
  const route = segments[0]?.toLowerCase();
  const value = segments[1];
  if (segments.length === 2 && value) {
    if (route === 'article') return handleArticle(env, request, config, value, lang);
    if (route === 'author') return handleAuthor(env, request, config, value.toLowerCase(), lang);
    if (route === 'tag') return handleTag(env, request, config, value, lang);
  }
  if (segments.length === 1) {
    if (route === 'search') return handleSearch(env, request, config, lang);
    const category = CATEGORIES.find((c) => categorySlug(c) === route);
    if (category) return handleCategory(env, request, config, category, lang);
  }
  const staticPath = `/${segments.join('/').toLowerCase()}`;
  const staticPage = staticMeta(staticPath, lang);
  if (staticPage) return handleStaticPage(env, request, config, staticPath, staticPage, lang);

  // Preserve the CMS and files handled by Pages, but do not let the SPA's
  // catch-all rewrite return an indexable homepage for a missing reader URL.
  if (
    route === 'admin' ||
    /^\/(assets|ads|\.well-known|cdn-cgi)\//.test(pathname) ||
    /\.[^/]+$/.test(pathname)
  ) {
    return env.ASSETS.fetch(request);
  }
  return readerError(env, request, config, lang, 404);
}
