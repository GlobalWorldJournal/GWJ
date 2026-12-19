/** The initial page works without JavaScript. Keep its important dimensions and
 * ordering aligned with SiteLayout, Home and ArticlePage when React takes over. */
import {
  CATEGORIES,
  categorySlug,
  LANGUAGE_NAMES,
  localePrefix,
  SLUG_PATTERN,
  SUPPORTED_LANGUAGES,
  type Language,
  type PublicArticle,
} from '@gwj/shared-types';
import { categoryLabel, translate } from '../lib/dictionary';
import { formatDate, formatDateTime, formatDateline, wasUpdated } from '../lib/format';
import { BRIEF_COUNT, OPENING_SIZE, isFresh, sortForHome, spaceHeadlines } from '../lib/homeOrder';
import { relatedReading, type StoryLink } from '../lib/relatedReading';
import { SITE_NAME } from '../lib/pageMeta';
import { IMAGE_SIZES, responsiveImage, type ResponsiveImageProps } from '../lib/responsiveImage';
import type { ReaderList } from '../lib/serverData';
import { escapeHtml, markdownToHtml } from './markdown';
import { articleTags } from './seo';

/** The preload and the visible hero must select the same rendition as React. */
export function renditionAttributes({ srcSet, sizes }: ResponsiveImageProps, prefix = ''): string {
  return srcSet && sizes
    ? ` ${prefix}srcset="${escapeHtml(srcSet)}" ${prefix}sizes="${escapeHtml(sizes)}"`
    : '';
}

function masthead(lang: Language, alternate: (edition: Language) => string, home = false) {
  const prefix = localePrefix(lang);
  const date = new Date();
  const languages = SUPPORTED_LANGUAGES.map(
    (edition) =>
      `<a lang="${edition}" href="${escapeHtml(alternate(edition))}"${edition === lang ? ' aria-current="page" class="font-bold"' : ''}>${LANGUAGE_NAMES[edition]}</a>`,
  ).join('');
  const sections = CATEGORIES.map(
    (section) =>
      `<a href="${prefix}/${categorySlug(section)}">${escapeHtml(categoryLabel(section, lang))}</a>`,
  ).join('');
  const heading = home ? 'h1' : 'p';
  return `<header class="mx-auto w-full max-w-6xl bg-paper px-4 pt-2 sm:pt-3">
    <div class="flex min-h-11 items-center justify-between gap-3 font-label text-xs sm:min-h-9 sm:text-[0.8125rem]">
      <time datetime="${date.toISOString()}">${escapeHtml(formatDateline(date, lang))}</time>
      <nav class="flex gap-2 sm:gap-4" aria-label="${translate(lang, 'language')}">${languages}</nav>
    </div>
    <${heading} class="border-b border-ink pt-2 pb-4 sm:pt-4 sm:pb-6">
      <a href="${prefix || '/'}" class="mx-auto block w-full sm:w-[88%]">
        <img src="/brand/masthead.svg" alt="${SITE_NAME}" width="4044" height="310" fetchpriority="high" class="block h-auto w-full" />
      </a>
    </${heading}>
    <nav aria-label="${translate(lang, 'sections')}" class="flex min-h-11 items-center gap-5 overflow-x-auto font-label text-sm font-bold lg:justify-center lg:gap-9 xl:gap-12">${sections}</nav>
    <div class="h-1.5 border-t-2 border-b border-ink"></div>
  </header>`;
}

function main(content: string, withRail = true) {
  const columns = withRail
    ? `<div class="mx-auto max-w-3xl wrap-anywhere lg:max-w-none">
        <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_calc(301px+1rem)] lg:gap-x-4">${content}</div>
      </div>`
    : content;
  return `<main id="main" class="mx-auto w-full max-w-6xl px-4 pt-5 pb-7">${columns}</main>`;
}

function photo(article: PublicArticle, image: ResponsiveImageProps, priority: boolean) {
  return `<img src="${escapeHtml(image.src)}"${renditionAttributes(image)} alt="${escapeHtml(article.heroImage?.alt || article.title)}" width="${image.width}" height="${image.height}" class="aspect-[3/2] w-full object-cover" decoding="async" ${priority ? 'fetchpriority="high"' : 'loading="lazy"'} />`;
}

function dateline(article: PublicArticle) {
  const { language, publishedAt } = article;
  if (!publishedAt) return '';
  return `<time datetime="${publishedAt}">${escapeHtml(formatDate(publishedAt, language))}</time>`;
}

function correctionsAndTopics(story: PublicArticle) {
  const lang = story.language;
  const notes = (story.corrections ?? [])
    .map(
      ({ at, text }) =>
        `<li><time datetime="${at}">${escapeHtml(formatDateTime(at, lang))}</time> ${escapeHtml(text)}</li>`,
    )
    .join('');
  // The list API matches exact stored labels, not normalized variations.
  const topics = articleTags(story)
    .filter(
      (tag) =>
        story.tags.includes(tag) && tag !== '.' && tag !== '..' && !/[\p{Cc}\p{Cs}]/u.test(tag),
    )
    .map(
      (tag) =>
        `<a class="underline" href="${localePrefix(lang)}/tag/${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`,
    )
    .join(' · ');
  return (
    (notes
      ? `<section class="mt-6 border-t border-rule pt-4"><h2 id="corrections-heading" class="label text-xs">${translate(lang, 'corrections')}</h2><ul>${notes}</ul></section>`
      : '') +
    (topics
      ? `<nav class="mt-5 text-sm" aria-label="${translate(lang, 'topics')}">${topics}</nav>`
      : '')
  );
}

function nextStories(article: PublicArticle, pool: readonly StoryLink[]) {
  const { topics, remaining } = relatedReading(article, pool);
  const picks = topics.length
    ? topics
    : remaining.filter((item) => item.category === article.category).slice(0, 3);
  if (!picks.length) return '';
  const lang = article.language;
  const label = topics.length
    ? translate(lang, 'relatedCoverage')
    : translate(lang, 'moreIn', { x: categoryLabel(article.category, lang) });
  const links = picks
    .map(
      (item) =>
        `<li><a href="${localePrefix(lang)}/article/${item.slug}" class="block py-2 font-body font-bold leading-snug hover:text-accent">${escapeHtml(item.title)}</a></li>`,
    )
    .join('');
  return `<nav aria-labelledby="related-coverage" class="mt-5"><h2 id="related-coverage" class="label text-xs text-accent">${escapeHtml(label)}</h2><ul class="divide-y divide-rule">${links}</ul></nav>`;
}

export function articleContentHtml(
  article: PublicArticle,
  hero?: ResponsiveImageProps,
  pool: readonly StoryLink[] = [],
): string {
  const { language: lang, publishedAt, updatedAt, heroImage } = article;
  const header = masthead(lang, (edition) => {
    const prefix = localePrefix(edition);
    const slug =
      edition === lang
        ? article.slug
        : article.translations?.find((t) => t.status === 'published' && t.language === edition)
            ?.slug;
    return slug && SLUG_PATTERN.test(slug) ? `${prefix}/article/${slug}` : prefix || '/';
  });
  const parts = ['<article class="min-w-0"><header>'];
  if (article.kicker) parts.push(`<p class="kicker mb-2">${escapeHtml(article.kicker)}</p>`);
  parts.push(
    `<h1 class="headline text-3xl text-ink sm:text-4xl md:text-5xl">${escapeHtml(article.title)}</h1>`,
  );
  if (article.deck)
    parts.push(
      `<p class="mt-3 font-body text-lg leading-snug text-ink-soft sm:text-xl">${escapeHtml(article.deck)}</p>`,
    );
  parts.push(`<div class="label mt-3 flex min-h-10 flex-wrap items-center gap-x-2 text-[0.6875rem] text-ink-soft">
    <p>${escapeHtml(translate(lang, 'by'))} ${escapeHtml(article.author)}</p>
    <a href="${localePrefix(lang)}/${categorySlug(article.category)}">${escapeHtml(categoryLabel(article.category, lang))}</a>
    ${dateline(article)}`);
  if (wasUpdated(publishedAt, updatedAt)) {
    parts.push(
      `<time datetime="${updatedAt}">${escapeHtml(translate(lang, 'updated', { x: formatDateTime(updatedAt, lang) }))}</time>`,
    );
  }
  // Reserve the reading toolbar's height until the browser can offer local actions.
  parts.push(
    '</div></header><div aria-hidden="true" class="mt-3 h-12 border-y border-rule sm:h-11"></div>',
  );
  if (hero && heroImage) {
    parts.push(
      `<div class="mt-5"><figure>${photo(article, hero, true)}` +
        (heroImage.caption
          ? `<figcaption class="mt-2 font-label text-xs leading-normal text-ink-soft">${escapeHtml(heroImage.caption)}</figcaption>`
          : '') +
        '</figure></div>',
    );
  }
  parts.push(`<div class="mx-auto mt-5 max-w-[680px]">
      <div class="prose-article font-body text-[1.125rem] leading-[1.7] text-ink [&_a]:underline [&_h2]:text-2xl [&_h3]:text-xl [&_ol]:list-decimal [&_ul]:list-disc">
        ${markdownToHtml(article.body, article.kicker === 'GWJ Data')}
      </div>
      ${correctionsAndTopics(article)}
      ${nextStories(article, pool)}
    </div></article>`);
  return header + main(parts.join('\n'));
}

function headline(story: PublicArticle, variant: 'lead' | 'feature' | 'brief') {
  const { language, slug, title, deck, heroImage, kicker } = story;
  const lead = variant === 'lead';
  const brief = variant === 'brief';
  const size = lead
    ? 'text-[2rem] leading-[1.06] sm:text-[2.5rem]'
    : brief
      ? 'text-lg'
      : 'text-2xl';
  const image =
    !brief && heroImage
      ? photo(
          story,
          responsiveImage(heroImage, lead ? IMAGE_SIZES.lead : IMAGE_SIZES.feature, 1200, 800),
          lead,
        )
      : '';
  return `<article class="flex min-w-0 flex-col gap-2 wrap-anywhere">
    ${image}
    ${kicker && !brief ? `<span class="kicker">${escapeHtml(kicker)}</span>` : ''}
    <h2 class="headline text-ink ${size}"><a href="${localePrefix(language)}/article/${slug}">${escapeHtml(title)}</a></h2>
    ${deck && !brief ? `<p class="text-ink-soft text-[0.95rem] leading-snug">${escapeHtml(deck)}</p>` : ''}
    <p class="label text-[0.6875rem] text-ink-soft">${dateline(story)}</p>
  </article>`;
}

function frontPage(articles: PublicArticle[]) {
  const all = sortForHome(articles);
  const now = Date.now();
  const news = spaceHeadlines(
    all.filter((a) => a.category !== 'Opinion'),
    now,
  );
  const lead = news[0] ?? all[0];
  if (!lead) return '';
  const opinion = all.filter((a) => a.category === 'Opinion' && a !== lead && isFresh(a, now));
  const left = news.slice(1, OPENING_SIZE + BRIEF_COUNT);
  const rest = news.slice(OPENING_SIZE + BRIEF_COUNT, 17);
  return `<section class="front-grid wrap-anywhere lg:grid-rows-[auto_1fr]">
    <div class="lg:col-start-2 lg:row-start-1 lg:border-l lg:border-rule lg:pl-4">${headline(lead, 'lead')}</div>
    <div class="flex flex-col gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
      ${left.map((a, i) => headline(a, i === 0 ? 'feature' : 'brief')).join('')}
    </div>
    <div class="flex flex-col gap-4 lg:col-start-2 lg:row-start-2 lg:border-l lg:border-rule lg:pl-4">
      ${rest.map((a) => headline(a, 'brief')).join('')}
    </div>
    <div class="flex flex-col gap-4 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:border-l lg:border-rule lg:pl-4">
      ${opinion
        .slice(0, 6)
        .map((a) => headline(a, 'brief'))
        .join('')}
    </div>
  </section>`;
}

export function listContentHtml(list: ReaderList, articles: PublicArticle[]) {
  const { lang } = list;
  const header = masthead(
    lang,
    (edition) => {
      const prefix = localePrefix(edition);
      if (list.kind === 'category') return `${prefix}/${categorySlug(list.category)}`;
      if (list.kind === 'tag' && edition === lang)
        return `${prefix}/tag/${encodeURIComponent(list.tag)}`;
      return prefix || '/';
    },
    list.kind === 'home',
  );
  if (list.kind === 'home') return header + main(frontPage(articles), false);
  const isSection = list.kind === 'category';
  const title = isSection
    ? categoryLabel(list.category, lang)
    : translate(lang, 'taggedTitle', { x: list.tag });
  return (
    header +
    main(`<section class="min-w-0">
      <h1 class="headline mb-5 border-b-2 border-ink pb-2 text-3xl text-ink">${escapeHtml(title)}</h1>
      <div class="grid grid-cols-1 gap-6 ${isSection ? 'sm:grid-cols-2' : ''}">${articles.map((a) => headline(a, isSection ? 'feature' : 'brief')).join('')}</div>
    </section>`)
  );
}
