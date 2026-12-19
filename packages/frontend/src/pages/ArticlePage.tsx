import { useState } from 'react';
import { ReadingTools } from '../components/ReadingTools';
import { Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { categorySlug, metaProfilesFor, type Category, type Language } from '@gwj/shared-types';
import { getArticle, getArticles, ApiRequestError } from '../lib/api';
import { useLang } from '../lib/i18n';
import { LocaleLink, localizePath } from '../lib/locale';
import { categoryLabel } from '../lib/dictionary';
import { articleMeta } from '../lib/pageMeta';
import { readerSiteUrl, usePageMeta } from '../lib/usePageMeta';
import { Kicker } from '../components/Kicker';
import { Byline } from '../components/Byline';
import { isCurrentLive } from '@gwj/shared-types';
import { StoryChanges } from '../components/StoryChanges';
import { EditorialStory } from '../components/EditorialStory';
import {
  CorrectionsNote,
  PreferredSourceLink,
  ShareBar,
  TopicTags,
} from '../components/ArticleExtras';
import { relatedReading } from '../lib/relatedReading';
import { readingMinutes } from '../lib/format';
import { IMAGE_SIZES, responsiveImage } from '../lib/responsiveImage';
import { StoryList } from '../components/StoryList';
import { ArticleCard } from '../components/ArticleCard';
import { NewsletterSignup } from '../components/NewsletterSignup';
import { InstagramIcon, ThreadsIcon } from '../components/SocialIcons';
import { PageWithRail } from '../components/PageWithRail';
import { useEditionArticles } from '../components/SiteRail';
import { useReportView } from '../lib/popular';
import { useArticleEngagement } from '../lib/engagement';
import { ArticleSkeleton } from '../components/Skeletons';
import { StatusMessage } from '../components/StatusMessage';
import { NotFound } from './NotFound';

// Two rows of three related stories on desktop and a shorter author list.
const RELATED_LIMIT = 6;
const AUTHOR_LIMIT = 4;
const POOL_LIMIT = 50;
const LIVE_REFRESH_MS = 60_000;

/** Same-category, same-edition stories, fetched only once the article resolves. */
function useCategoryArticles(category: Category | undefined, lang: Language) {
  return useQuery({
    queryKey: ['articles', 'related', category, lang],
    queryFn: ({ signal }) => getArticles({ category, language: lang, limit: POOL_LIMIT }, signal),
    enabled: Boolean(category),
    staleTime: 60_000,
  });
}

export function ArticlePage() {
  const { slug } = useParams<{ slug: string }>();
  const { lang, t } = useLang();
  const [focusId, setFocusId] = useState<string>();

  const { data, isPending, isError, error } = useQuery({
    queryKey: ['article', slug],
    queryFn: ({ signal }) => {
      if (!slug) {
        throw new Error('Missing article slug');
      }
      return getArticle(slug, signal);
    },
    enabled: Boolean(slug),
    refetchInterval: ({ state }) =>
      state.data && isCurrentLive(state.data) ? LIVE_REFRESH_MS : false,
  });

  // These run in parallel with (and never block) the article query. The hooks
  // are always called; the queries self-gate via `enabled`/derived inputs.
  const unavailable = error instanceof ApiRequestError && error.status >= 400 && error.status < 500;
  const story = isError && (unavailable || data?.kicker !== 'GWJ Live') ? undefined : data;
  usePageMeta(story ? articleMeta(story) : null, story);
  const editionQuery = useEditionArticles(lang);
  const categoryQuery = useCategoryArticles(data?.category, lang);
  useReportView(data?.id);
  const { bodyRef, onRequested } = useArticleEngagement(
    story && story.slug === slug && story.language === lang ? story.id : undefined,
  );

  if (isPending) {
    // Same root as the loaded page, so the rail keeps its place while the story loads.
    return (
      <PageWithRail>
        <ArticleSkeleton />
      </PageWithRail>
    );
  }

  if (!story) {
    if (error instanceof ApiRequestError && error.status === 404) {
      return <NotFound />;
    }
    return <StatusMessage title={t('loadingError')} detail={t('tryAgain')} />;
  }

  const article = story;
  const focused = focusId === article.id;
  // Mirror the worker's redirect for an old slug or the wrong edition prefix.
  if (article.slug !== slug || article.language !== lang) {
    return <Navigate to={localizePath(article.language, `/article/${article.slug}`)} replace />;
  }
  const editionPool = editionQuery.data?.data ?? [];
  const categoryPool = categoryQuery.data?.data ?? [];

  // Reserve the strongest topic matches first. Each remaining headline can
  // appear in either the author list or the section grid, never in both.
  const { topics, remaining } = relatedReading(article, [...editionPool, ...categoryPool]);
  const byAuthor = remaining.filter((a) => a.author === article.author).slice(0, AUTHOR_LIMIT);
  const related = remaining
    .filter((a) => a.category === article.category && !byAuthor.includes(a))
    .slice(0, RELATED_LIMIT);

  const categoryName = categoryLabel(article.category, lang);
  const profiles = metaProfilesFor(article.language);

  // "More in {category}": a full-width band under both columns, like WSJ.
  const moreInCategory =
    related.length > 0 ? (
      <section className="mt-8 border-t-2 border-ink pt-4">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <h2 className="headline text-2xl text-ink">{t('moreIn', { x: categoryName })}</h2>
          <LocaleLink
            to={`/${categorySlug(article.category)}`}
            className="label text-[0.6875rem] text-accent transition-colors hover:text-ink"
          >
            {t('more', { x: categoryName })}
          </LocaleLink>
        </div>
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {related.map((a) => (
            <ArticleCard
              key={a.id}
              article={a}
              variant="standard"
              showImage={Boolean(a.heroImage)}
              showByline={false}
            />
          ))}
        </div>
      </section>
    ) : null;

  return (
    <PageWithRail exclude={article.id} bottom={moreInCategory} focused={focused}>
      <article className="min-w-0">
        <header>
          {article.kicker ? <Kicker className="mb-2 block">{article.kicker}</Kicker> : null}
          <h1 className="headline text-3xl text-ink sm:text-4xl md:text-5xl">{article.title}</h1>
          {article.deck ? (
            <p className="mt-3 font-body text-lg leading-snug text-ink-soft sm:text-xl">
              {article.deck}
            </p>
          ) : null}
          <Byline
            className="mt-3"
            author={article.author}
            category={article.category}
            publishedAt={article.publishedAt}
            updatedAt={article.updatedAt}
            readingMinutes={readingMinutes(article.body)}
            showPortrait
          />
        </header>
        <ReadingTools
          key={`${article.id}:${article.updatedAt}`}
          article={article}
          bodyRef={bodyRef}
          focused={focused}
          onFocusChange={(on) => setFocusId(on ? article.id : undefined)}
        />

        {article.heroImage ? (
          <figure className="mt-5">
            <img
              {...responsiveImage(article.heroImage, IMAGE_SIZES.articleHero, 1200, 800)}
              alt={article.heroImage.alt}
              className="aspect-[3/2] w-full object-cover"
              loading="eager"
              fetchPriority="high"
              decoding="async"
            />
            {article.heroImage.caption ? (
              <figcaption className="mt-2 font-label text-xs leading-normal text-ink-soft">
                {article.heroImage.caption}
              </figcaption>
            ) : null}
          </figure>
        ) : null}

        {/* The headline and lead image align with the grid. Limit only the reading measure. */}
        <div className="mx-auto mt-5 max-w-[680px]">
          {isError ? (
            <p role="status" className="mb-3 text-accent">
              {t('loadingError')} {t('tryAgain')}
            </p>
          ) : null}
          <div ref={bodyRef}>
            <EditorialStory key={article.id} article={article} />
          </div>

          <CorrectionsNote corrections={article.corrections ?? []} />
          <StoryChanges key={article.id} article={article} />
          <div hidden={focused}>
            {topics.length > 0 ? (
              <nav aria-labelledby="related-coverage" className="mt-5">
                <h2 id="related-coverage" className="label text-xs text-accent">
                  {t('relatedCoverage')}
                </h2>
                <ul className="divide-y divide-rule">
                  {topics.map((item) => (
                    <li key={item.id}>
                      <LocaleLink
                        to={`/article/${item.slug}`}
                        className="block py-2 font-body font-bold leading-snug hover:text-accent"
                      >
                        {item.title}
                      </LocaleLink>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
            <TopicTags tags={article.tags} />
            <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-rule pt-2">
              <ShareBar
                title={article.title}
                url={new URL(
                  localizePath(article.language, `/article/${article.slug}`),
                  readerSiteUrl(),
                ).toString()}
              />
              <PreferredSourceLink />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 font-label text-xs text-ink-soft">
              <span>{t('followGWJ')}</span>
              <a
                href={profiles.instagram}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('onInstagram')}
                className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-ink hover:text-accent"
              >
                <InstagramIcon className="size-4" />
                Instagram
              </a>
              <a
                href={profiles.threads}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('onThreads')}
                className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-ink hover:text-accent"
              >
                <ThreadsIcon className="size-4" />
                Threads
              </a>
            </div>

            <NewsletterSignup
              key={article.id}
              className="mt-2 border-t border-rule pt-5"
              onRequested={onRequested}
            />

            {byAuthor.length > 0 ? (
              <section className="mt-6 border-t border-rule pt-5">
                <h2 className="headline mb-3 text-lg text-ink">
                  {t('moreFrom', { x: article.author })}
                </h2>
                <StoryList articles={byAuthor} showDeck={false} />
              </section>
            ) : null}
          </div>
        </div>
      </article>
    </PageWithRail>
  );
}
