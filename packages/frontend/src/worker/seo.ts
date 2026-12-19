import {
  authorSlug,
  categorySlug,
  LANGUAGE_LOCALES,
  localePrefix,
  MENTION_PROFILE_URL,
  metaProfilesFor,
  TELEGRAM_CHANNEL_URL,
  TELEGRAM_CHANNEL_URL_ES,
  type Language,
  type PublicArticle,
} from '@gwj/shared-types';
import { bylineWriter } from '../lib/authorProfiles';
import { categoryLabel } from '../lib/dictionary';
import { articleDescription, SITE_NAME } from '../lib/pageMeta';

export const DEFAULT_SITE_URL = 'https://globalworldjournal.com';
export const TWITTER_HANDLE = '@globalworldjrnl';
/** Every page may show large image previews in search and Discover. */
export const DEFAULT_ROBOTS = 'max-image-preview:large';

export type JsonLd = Record<string, unknown>;

/** Build a site-absolute URL for an edition-relative path under a given edition. */
export function editionUrl(siteUrl: string, lang: Language, relPath: string): string {
  const prefix = localePrefix(lang);
  if (relPath === '/') {
    return `${siteUrl}${prefix || '/'}`;
  }
  return `${siteUrl}${prefix}${relPath}`;
}

/** Personal pages, profile links and one-time actions stay out of search results. */
export const UNINDEXED_STATIC_PATHS: ReadonlySet<string> = new Set([
  '/library',
  '/instagram',
  '/newsletter/confirm',
  '/newsletter/unsubscribe',
]);

export interface ShareImage {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
}

/** The default card is strictly for link previews, never an editorial photograph. */
export function shareImage(siteUrl: string, article?: PublicArticle): ShareImage {
  const custom = article?.seo.ogImage;
  if (custom && custom !== article?.heroImage?.url) return { url: custom };
  return (
    article?.heroImage ?? {
      url: `${siteUrl}/brand/share.png`,
      alt: SITE_NAME,
      width: 1200,
      height: 630,
    }
  );
}

export interface SocialMetaOptions {
  title: string;
  description: string;
  url: string;
  image?: ShareImage;
  type: 'website' | 'article';
  lang: Language;
}

interface SocialMetaTag {
  attribute: 'name' | 'property';
  key: string;
  content: string;
}

/** Shared values for the HTML response and the live document after navigation. */
export function socialMeta({
  title,
  description,
  url,
  image,
  type,
  lang,
}: SocialMetaOptions): SocialMetaTag[] {
  const og = (key: string, content: string): SocialMetaTag => ({
    attribute: 'property',
    key: `og:${key}`,
    content,
  });
  const twitter = (key: string, content: string): SocialMetaTag => ({
    attribute: 'name',
    key: `twitter:${key}`,
    content,
  });
  const tags = [
    og('type', type),
    og('site_name', SITE_NAME),
    og('locale', LANGUAGE_LOCALES[lang]),
    og('title', title),
    og('description', description),
    og('url', url),
    twitter('card', image ? 'summary_large_image' : 'summary'),
    twitter('site', TWITTER_HANDLE),
    twitter('title', title),
    twitter('description', description),
  ];
  if (image) {
    tags.push(og('image', image.url), twitter('image', image.url));
    if (image.width && image.height) {
      tags.push(og('image:width', String(image.width)), og('image:height', String(image.height)));
    }
    if (image.alt) tags.push(og('image:alt', image.alt), twitter('image:alt', image.alt));
  }
  return tags;
}

/** Use the newsroom's recommended six topics and skip overlong labels intact. */
const MAX_ARTICLE_TAGS = 6;
const MAX_TAG_LENGTH = 80;

export function articleTags(article: PublicArticle): string[] {
  const tags = new Map<string, string>();
  for (const raw of article.tags) {
    const tag = raw.trim().replace(/\s+/gu, ' ').normalize('NFC');
    if (!tag || Array.from(tag).length > MAX_TAG_LENGTH) continue;
    const key = tag.toLocaleLowerCase(article.language);
    if (!tags.has(key)) tags.set(key, tag);
    if (tags.size === MAX_ARTICLE_TAGS) break;
  }
  return Array.from(tags.values());
}

export function articleExtraMeta(article: PublicArticle) {
  const extraMeta = [
    { property: 'article:section', content: categoryLabel(article.category, article.language) },
    { property: 'article:author', content: article.author },
  ];
  if (article.publishedAt) {
    extraMeta.push({ property: 'article:published_time', content: article.publishedAt });
  }
  extraMeta.push({ property: 'article:modified_time', content: article.updatedAt });

  for (const tag of articleTags(article)) extraMeta.push({ property: 'article:tag', content: tag });
  return extraMeta;
}

function publisherLogo(siteUrl: string): JsonLd {
  return { '@type': 'ImageObject', url: `${siteUrl}/brand/avatar.png`, width: 1080, height: 1080 };
}

export function organizationJsonLd(siteUrl: string, lang: Language): JsonLd {
  const profiles = metaProfilesFor(lang);
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    name: SITE_NAME,
    url: `${siteUrl}/`,
    logo: publisherLogo(siteUrl),
    sameAs: [
      TELEGRAM_CHANNEL_URL,
      TELEGRAM_CHANNEL_URL_ES,
      MENTION_PROFILE_URL,
      profiles.instagram,
      profiles.threads,
    ],
    alternateName: 'GWJ',
  };
}

export function websiteJsonLd(siteUrl: string): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${siteUrl}/`,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${siteUrl}/search?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };
}

export function newsArticleJsonLd(article: PublicArticle, url: string, siteUrl: string): JsonLd {
  const lang = article.language;
  const writer = bylineWriter(article.author, lang);
  const jsonLd: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.title,
    description: articleDescription(article),
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    articleSection: categoryLabel(article.category, lang),
    inLanguage: lang,
    isAccessibleForFree: true,
    author: {
      '@type': 'Person',
      name: article.author,
      ...(writer ? { url: editionUrl(siteUrl, lang, `/author/${authorSlug(writer.name)}`) } : {}),
    },
    publisher: {
      '@type': 'NewsMediaOrganization',
      name: SITE_NAME,
      logo: publisherLogo(siteUrl),
    },
  };
  const keywords = articleTags(article);
  if (keywords.length) jsonLd.keywords = keywords;
  if (article.deck) jsonLd.alternativeHeadline = article.deck;
  if (article.publishedAt) jsonLd.datePublished = article.publishedAt;
  jsonLd.dateModified = article.updatedAt;
  if (article.heroImage) jsonLd.image = [article.heroImage.url];
  // Published corrections, as schema.org asks news publishers to mark them.
  const corrections = article.corrections ?? [];
  if (corrections.length > 0) {
    jsonLd.correction = corrections.map((c) => ({
      '@type': 'CorrectionComment',
      text: c.text,
      datePublished: c.at,
    }));
  }
  return jsonLd;
}

/** Home › Section › Story, in the article's own edition. */
export function breadcrumbJsonLd(article: PublicArticle, url: string, siteUrl: string): JsonLd {
  const lang = article.language;
  const crumbs = [
    { name: SITE_NAME, item: editionUrl(siteUrl, lang, '/') },
    {
      name: categoryLabel(article.category, lang),
      item: editionUrl(siteUrl, lang, `/${categorySlug(article.category)}`),
    },
    { name: article.title, item: url },
  ];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      ...crumb,
    })),
  };
}
