import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { libraryFeed, useReaderLibrary } from '../lib/readerLibrary';
import { useEditionArticles } from '../components/SiteRail';
import { StoryList } from '../components/StoryList';
import { ListSkeleton } from '../components/Skeletons';

function RecentCoverage({ topics }: { topics: readonly string[] }) {
  const { lang, t } = useLang();
  const query = useEditionArticles(lang);
  if (query.isPending) return <ListSkeleton />;
  if (query.isError)
    return (
      <p role="alert">
        {t('loadingError')} {t('tryAgain')}
      </p>
    );
  const articles = libraryFeed(query.data.data, topics, lang);
  return articles.length ? <StoryList articles={articles} /> : <p>{t('emptyFeed')}</p>;
}

export function Library() {
  const { lang, t } = useLang();
  const { saved, topics, toggleSaved, toggleTopic, unavailable } = useReaderLibrary(lang);
  return (
    <div className="wrap-anywhere">
      <h1 className="headline border-b-2 border-ink pb-2 text-3xl sm:text-4xl">{t('library')}</h1>
      <p className="mt-3 font-label text-sm text-ink-soft">{t('libraryPrivacy')}</p>
      {unavailable ? (
        <p role="alert" className="mt-2 text-accent">
          {t('storageUnavailable')}
        </p>
      ) : null}
      <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-0">
        <section className="lg:pr-6">
          <h2 className="headline mb-3 text-2xl">{t('savedStories')}</h2>
          {saved.length ? (
            <ul className="divide-y divide-rule border-y border-rule">
              {saved.map((item) => (
                <li key={item.id} className="flex items-start gap-2 py-2">
                  <LocaleLink
                    to={`/article/${item.slug}`}
                    className="flex-1 py-2 font-bold leading-snug hover:text-accent"
                  >
                    {item.title}
                  </LocaleLink>
                  <button
                    type="button"
                    className="min-h-11 cursor-pointer font-label text-xs text-accent hover:underline"
                    aria-label={`${t('removeBookmark')} ${item.title}`}
                    onClick={() => toggleSaved(item)}
                  >
                    {t('removeBookmark')}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('emptyBookmarks')}</p>
          )}
        </section>
        <section className="lg:border-l lg:border-rule lg:pl-6">
          <h2 className="headline mb-3 text-2xl">{t('followedTopics')}</h2>
          {topics.length ? (
            <>
              <ul className="flex flex-wrap gap-2 font-label text-sm">
                {topics.map((tag) => (
                  <li key={tag} className="flex max-w-full items-center border border-rule">
                    <LocaleLink
                      className="px-3 py-2.5 font-semibold hover:text-accent"
                      to={`/tag/${encodeURIComponent(tag)}`}
                    >
                      {tag}
                    </LocaleLink>
                    <button
                      type="button"
                      className="size-11 shrink-0 cursor-pointer border-l border-rule text-lg hover:text-accent"
                      aria-label={t('unfollowTopic', { x: tag })}
                      onClick={() => toggleTopic(tag)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              <h3 className="label mt-6 mb-4 border-t-2 border-ink pt-3 text-xs font-bold">
                {t('recentCoverage')}
              </h3>
              <RecentCoverage topics={topics} />
            </>
          ) : (
            <p>{t('emptyTopics')}</p>
          )}
        </section>
      </div>
      <LocaleLink
        className="mt-6 inline-flex min-h-11 items-center font-label text-sm font-semibold text-accent hover:underline"
        to="/"
      >
        {t('backToFrontPage')}
      </LocaleLink>
    </div>
  );
}
