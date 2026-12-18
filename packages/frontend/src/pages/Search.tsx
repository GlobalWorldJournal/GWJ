import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { searchArticles } from '../lib/api';
import { useLang } from '../lib/i18n';
import { searchMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';
import { usePagedArticles } from '../lib/usePagedArticles';
import { StoryList } from '../components/StoryList';
import { LoadMore } from '../components/LoadMore';
import { StatusMessage } from '../components/StatusMessage';

export function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { lang, t } = useLang();
  usePageMeta(searchMeta(lang));
  const query = searchParams.get('q') ?? '';
  const hasQuery = query.trim().length > 0;

  const { articles, isPending, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    usePagedArticles(
      ['search', query, lang],
      (page, signal) => searchArticles(query, page, lang, signal),
      hasQuery,
    );

  function submit(next: string) {
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        if (next) {
          updated.set('q', next);
        } else {
          updated.delete('q');
        }
        return updated;
      },
      { preventScrollReset: true },
    );
  }

  return (
    <section>
      <h1 className="headline mb-4 text-3xl text-ink">{t('search')}</h1>

      {/* Keyed by the URL's query: following a topic link while already on this
          page shows that query in the box, without syncing state in an effect. */}
      <SearchForm key={query} initial={query} onSubmit={submit} />

      {!hasQuery ? (
        <StatusMessage title={t('searchPrompt')} detail={t('searchPromptDetail')} />
      ) : isPending ? (
        <StatusMessage title={t('searching')} />
      ) : isError ? (
        <StatusMessage title={t('searchFailed')} detail={t('tryAgain')} />
      ) : articles.length === 0 ? (
        <StatusMessage title={t('noResults')} detail={t('noResultsFor', { x: query })} />
      ) : (
        <StoryList articles={articles} showByline />
      )}
      <LoadMore
        hasMore={hasNextPage}
        loading={isFetchingNextPage}
        onLoadMore={() => void fetchNextPage()}
      />
    </section>
  );
}

function SearchForm({ initial, onSubmit }: { initial: string; onSubmit: (query: string) => void }) {
  const { t } = useLang();
  const [draft, setDraft] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft.trim());
      }}
      className="mb-5 flex items-center gap-2 border-b-2 border-ink pb-1"
    >
      <input
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={t('searchPlaceholder')}
        aria-label={t('searchPlaceholder')}
        className="min-h-11 min-w-0 flex-1 bg-transparent font-body text-lg text-ink placeholder:text-muted"
      />
      <button type="submit" className="label min-h-11 shrink-0 px-1 text-[0.75rem] text-accent">
        {t('search')}
      </button>
    </form>
  );
}
