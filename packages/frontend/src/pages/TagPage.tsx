import { useParams } from 'react-router-dom';
import { getArticles } from '../lib/api';
import { useReaderLibrary } from '../lib/readerLibrary';
import { useLang } from '../lib/i18n';
import { tagMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';
import { StoryList } from '../components/StoryList';
import { StatusMessage } from '../components/StatusMessage';
import { ListSkeleton } from '../components/Skeletons';
import { NotFound } from './NotFound';
import { LoadMore } from '../components/LoadMore';
import { LIST_PAGE_SIZE, usePagedArticles } from '../lib/usePagedArticles';

/** Every story in this edition carrying one tag (linked from an article's topics). */
export function TagPage() {
  const { tag } = useParams<{ tag: string }>();
  if (!tag?.trim() || tag !== tag.trim() || /\p{Cc}/u.test(tag)) return <NotFound />;
  return <TagView tag={tag} />;
}

function TagView({ tag }: { tag: string }) {
  const { lang, t } = useLang();
  const { topics, toggleTopic, unavailable } = useReaderLibrary(lang);
  const following = topics.includes(tag);
  const { articles, isPending, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    usePagedArticles(['articles', 'tag', tag, lang], (page, signal) =>
      getArticles({ tag, language: lang, limit: LIST_PAGE_SIZE, page }, signal),
    );

  usePageMeta(articles.length ? tagMeta(tag, lang) : null);
  if (isPending) return <ListSkeleton />;
  if (isError) {
    return <StatusMessage title={t('loadingError')} detail={t('tryAgain')} />;
  }

  if (!articles.length) return <NotFound />;

  return (
    <section>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink pb-2">
        <h1 className="headline text-3xl text-ink">{t('taggedTitle', { x: tag })}</h1>
        <button
          type="button"
          aria-pressed={following}
          className="min-h-11 cursor-pointer border border-ink px-3 font-label text-sm font-semibold hover:underline aria-pressed:bg-ink aria-pressed:text-paper"
          onClick={() => toggleTopic(tag)}
        >
          {t(following ? 'unfollowTopic' : 'followTopic', { x: tag })}
        </button>
      </div>
      {unavailable ? (
        <p role="alert" className="mb-3 text-sm text-accent">
          {t('storageUnavailable')}
        </p>
      ) : null}
      <StoryList articles={articles} />
      <LoadMore
        hasMore={hasNextPage}
        loading={isFetchingNextPage}
        onLoadMore={() => void fetchNextPage()}
      />
    </section>
  );
}
