import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  localePrefix,
  type Language,
  type PublicArticle,
} from '@gwj/shared-types';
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
} from '../worker/seo';
import { useLang } from './i18n';
import { stripLocale } from './locale';
import { profilePathForEdition } from './authorProfiles';
import { SITE_NAME, type PageMeta } from './pageMeta';

const CANONICAL = 'link[rel="canonical"]';

/** The worker's configured public origin also applies to links copied from previews. */
export function readerSiteUrl(): string {
  const link = document.head.querySelector<HTMLLinkElement>(CANONICAL);
  return link?.href ? new URL(link.href).origin : DEFAULT_SITE_URL;
}

/** Keep identical server-rendered nodes intact. A shorter group drops obsolete
 * fields, e.g. a custom card must not inherit the previous photo's dimensions. */
function syncGroup(selector: string, next: Element[]) {
  const current = document.head.querySelectorAll(selector);
  current.forEach((node, index) => {
    const replacement = next[index];
    if (!replacement) node.remove();
    else if (!node.isEqualNode(replacement)) node.replaceWith(replacement);
  });
  for (const node of next.slice(current.length)) document.head.append(node);
}

function element(name: 'link' | 'meta' | 'script', attrs: Record<string, string>) {
  const node = document.createElement(name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

/** Route names are case-insensitive, but a topic is editorial text. Preserve
 * its case and encode it as one URL component, just as the worker does. */
function indexPath(raw: string): string {
  const path = raw.replace(/\/+$/, '') || '/';
  const tag = /^\/tag\/([^/]+)$/i.exec(path)?.[1];
  if (!tag) return path.toLowerCase();
  try {
    return `/tag/${encodeURIComponent(decodeURIComponent(tag))}`;
  } catch {
    // A malformed escape belongs to the error route. Never throw from a head update.
    return path;
  }
}

function alternateLinks(
  site: string,
  path: string,
  lang: Language,
  selfOnly: boolean,
  article?: PublicArticle,
) {
  const urls = new Map<string, string>();
  const url = editionUrl(site, lang, path);
  if (selfOnly || article) {
    urls.set(lang, url);
    for (const other of article?.translations ?? []) {
      if (other.status === 'published') {
        urls.set(other.language, editionUrl(site, other.language, `/article/${other.slug}`));
      }
    }
  } else {
    for (const code of SUPPORTED_LANGUAGES) {
      urls.set(code, editionUrl(site, code, profilePathForEdition(path, code)));
    }
  }
  urls.set('x-default', urls.get(DEFAULT_LANGUAGE) ?? url);
  return Array.from(urls, ([hreflang, href]) =>
    element('link', { rel: 'alternate', hreflang, href }),
  );
}

/** Keep one set of preview tags after SPA navigation. SiteLayout also calls this
 * hook with null on dynamic routes, so a resolved child or worker response for
 * the current URL must win over the layout's placeholder. */
export function usePageMeta(meta: PageMeta | null, article?: PublicArticle): void {
  const { pathname } = useLocation();
  const { lang: edition } = useLang();
  const title = meta?.title;
  const description = meta?.description;
  const missing = meta?.notFound ?? false;
  useEffect(() => {
    const site = readerSiteUrl();
    const lang = article?.language ?? edition;
    const raw = stripLocale(pathname);
    const path = article ? `/article/${article.slug}` : missing ? raw : indexPath(raw);
    const url = editionUrl(site, lang, path);
    const current = document.head.querySelector<HTMLLinkElement>(CANONICAL);
    const pending = title === undefined || description === undefined;
    const changed = current && current.href !== new URL(url).href;
    if (pending && (!changed || current.href === new URL(editionUrl(site, lang, raw)).href)) return;
    if (changed && document.head.querySelector('meta[property="og:type"][content="article"]')) {
      document.head
        .querySelector('link[rel="preload"][as="image"][fetchpriority="high"]')
        ?.remove();
    }

    const noIndex = missing || UNINDEXED_STATIC_PATHS.has(path);
    const robots = noIndex ? 'noindex' : path === '/search' ? 'noindex, follow' : DEFAULT_ROBOTS;
    const image = pending || noIndex ? undefined : shareImage(site, article);
    const preview = socialMeta({
      title: title ?? SITE_NAME,
      description: description ?? '',
      url,
      image,
      type: article ? 'article' : 'website',
      lang,
    });
    const tags = preview.map(({ attribute, key, content }) =>
      element('meta', { [attribute]: key, content }),
    );
    if (article) {
      for (const extra of articleExtraMeta(article)) tags.push(element('meta', extra));
    }

    if (document.title !== (title ?? SITE_NAME)) document.title = title ?? SITE_NAME;
    syncGroup('meta[name="description"]', [
      element('meta', { name: 'description', content: description ?? '' }),
    ]);
    syncGroup('meta[name="robots"]', [element('meta', { name: 'robots', content: robots })]);
    syncGroup(CANONICAL, [element('link', { rel: 'canonical', href: url })]);
    syncGroup(
      'link[rel="alternate"][hreflang]',
      alternateLinks(site, path, lang, missing || pending, article),
    );
    syncGroup('meta[property^="og:"],meta[name^="twitter:"],meta[property^="article:"]', tags);
    const feed = document.head.querySelector<HTMLLinkElement>(
      'link[rel="alternate"][type="application/rss+xml"]',
    );
    const feedPath = `${localePrefix(lang)}/feed.xml`;
    if (feed && feed.getAttribute('href') !== feedPath) feed.setAttribute('href', feedPath);

    const blocks = article
      ? [newsArticleJsonLd(article, url, site), breadcrumbJsonLd(article, url, site)]
      : [websiteJsonLd(site)];
    if (path === '/' && !missing && !pending) blocks.push(organizationJsonLd(site, lang));
    syncGroup(
      'script[data-gwj-jsonld]',
      blocks.map((block) => {
        const script = element('script', { type: 'application/ld+json', 'data-gwj-jsonld': '' });
        script.textContent = JSON.stringify(block).replace(/</g, '\\u003c');
        return script;
      }),
    );
  }, [pathname, edition, title, description, missing, article]);
}
