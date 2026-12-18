import { useParams } from 'react-router-dom';
import { findWriterBySlug, writerAvatarPath, type Writer } from '@gwj/shared-types';
import { getArticles } from '../lib/api';
import { useLang } from '../lib/i18n';
import { categoryLabel, writerTitle } from '../lib/dictionary';
import { authorMeta, notFoundMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';
import { writerPortraitUrl } from '../lib/format';
import { LIST_PAGE_SIZE, usePagedArticles } from '../lib/usePagedArticles';
import { StoryList } from '../components/StoryList';
import { AdSlot } from '../components/AdSlot';
import { LoadMore } from '../components/LoadMore';
import { StatusMessage } from '../components/StatusMessage';
import { ListSkeleton } from '../components/Skeletons';

export function AuthorPage() {
  const { slug = '' } = useParams();
  const { lang, t } = useLang();
  const writer = findWriterBySlug(slug.toLowerCase());
  usePageMeta(writer ? authorMeta(writer, lang) : notFoundMeta(lang));
  if (!writer) {
    return <StatusMessage title={t('authorNotFound')} detail={t('authorNotFoundDetail')} />;
  }
  return <AuthorView writer={writer} />;
}

/** A writer's profile and every story they wrote in this edition, newest first. */
function AuthorView({ writer }: { writer: Writer }) {
  const { lang, t } = useLang();
  const { articles, isPending, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    usePagedArticles(['articles', 'author', writer.name, lang], (page, signal) =>
      getArticles(
        { author: writer.name, language: lang, sort: 'latest', limit: LIST_PAGE_SIZE, page },
        signal,
      ),
    );
  const portrait = writerPortraitUrl(writerAvatarPath(writer.name));

  return (
    <section>
      <header className="mb-5 border-b-2 border-ink pb-4 text-center">
        {portrait ? (
          <img
            src={portrait}
            alt=""
            width={96}
            height={96}
            className="mx-auto mb-3 h-24 w-24 rounded-full object-cover"
          />
        ) : null}
        <h1 className="headline text-3xl text-ink sm:text-4xl">{writer.name}</h1>
        <p className="label mt-2 text-[0.6875rem] tracking-[0.12em] text-accent">
          {writerTitle(writer.title, lang)}
        </p>
        <p className="mt-3 font-body text-[0.95rem] leading-relaxed text-ink-soft">
          {t('authorCovers', {
            x: writer.name,
            y: writer.beats.map((beat) => categoryLabel(beat, lang)).join(', '),
          })}
        </p>
      </header>

      {isPending ? (
        <ListSkeleton heading={false} />
      ) : isError ? (
        <StatusMessage title={t('loadingError')} detail={t('tryAgain')} />
      ) : articles.length === 0 ? (
        <StatusMessage title={t('noStories')} detail={t('authorNoStories', { x: writer.name })} />
      ) : (
        <StoryList articles={articles} />
      )}
      <LoadMore
        hasMore={hasNextPage}
        loading={isFetchingNextPage}
        onLoadMore={() => void fetchNextPage()}
      />

      <AdSlot variant="leaderboard" sticky={false} className="mt-6" />
    </section>
  );
}
