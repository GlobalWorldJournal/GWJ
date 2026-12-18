import { useQuery } from '@tanstack/react-query';
import { Kicker } from '../components/Kicker';
import { Bar } from '../components/Skeletons';
import { getInstagramFeed } from '../lib/api';
import { categoryLabel } from '../lib/dictionary';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { responsiveImage } from '../lib/responsiveImage';

const GRID = 'grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8';
const IMAGE_SIZES = '(min-width: 1024px) 320px, (min-width: 640px) 33vw, 50vw';
const PAIR_SIZES = '(min-width: 768px) 372px, 50vw';
const LEAD_SIZES = '(min-width: 768px) 736px, 100vw';

/** Photo links from the edition's Instagram profile. The reader shell supplies page metadata. */
export function Instagram() {
  const { lang, t } = useLang();
  const feed = useQuery({
    queryKey: ['instagram', lang],
    queryFn: ({ signal }) => getInstagramFeed(lang, signal),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const count = feed.data?.data.length ?? 0;
  const single = count === 1;
  const pair = count === 2;

  return (
    <section
      className="mx-auto max-w-5xl"
      aria-labelledby="instagram-title"
      aria-busy={feed.isPending}
    >
      <h1
        id="instagram-title"
        className="headline mb-5 text-center text-3xl text-balance text-ink sm:mb-7 sm:text-4xl"
      >
        {t('instagramStories')}
      </h1>
      {feed.isPending ? (
        <div className={`${GRID} sm:grid-cols-3`}>
          <span className="sr-only" role="status">
            {t('loadingMore')}
          </span>
          {['first', 'second', 'third'].map((slot) => (
            <Bar key={slot} className="aspect-[4/5] motion-safe:animate-pulse" />
          ))}
        </div>
      ) : feed.isError || !feed.data.data.length ? (
        <div className="flex flex-col items-center gap-4 text-center">
          <p role="status" className="max-w-md text-balance text-ink-soft">
            {t(feed.isError ? 'loadingError' : 'instagramEmpty')}
          </p>
          {feed.isError ? (
            <button
              type="button"
              className="text-accent underline"
              onClick={() => void feed.refetch()}
            >
              {t('tryAgain')}
            </button>
          ) : null}
          <LocaleLink to="/" className="label bg-ink px-5 py-3 text-xs text-paper hover:bg-accent">
            {t('browseEdition')}
          </LocaleLink>
        </div>
      ) : (
        <ul className={`${GRID} ${count < 3 ? 'mx-auto max-w-3xl' : 'sm:grid-cols-3'}`}>
          {feed.data.data.map(({ slug, title, category, heroImage }, index) => {
            // A new edition can have just one delivery. On phones, an odd list
            // leads with the newest story, followed by complete two-card rows.
            const lead = index === 0 && count % 2 === 1;
            const span = single ? 'col-span-2' : lead ? 'col-span-2 sm:col-span-1' : '';
            const sizes = single
              ? LEAD_SIZES
              : pair
                ? PAIR_SIZES
                : lead
                  ? '(min-width: 1024px) 320px, (min-width: 640px) 33vw, 100vw'
                  : IMAGE_SIZES;
            const crop = single
              ? 'aspect-video'
              : lead
                ? 'aspect-video sm:aspect-[4/5]'
                : 'aspect-[4/5]';
            const heading = single
              ? 'text-2xl sm:text-4xl'
              : lead
                ? 'text-2xl'
                : 'text-base sm:text-2xl';
            return (
              <li key={slug} className={`min-w-0 ${span}`}>
                <LocaleLink
                  to={`/article/${slug}`}
                  state={{ fromInstagram: true }}
                  aria-labelledby={`story-${slug}`}
                  className="group flex flex-col items-start gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                >
                  {heroImage ? (
                    <img
                      {...responsiveImage(heroImage, sizes, 400, 500)}
                      className={`mb-1 h-auto w-full object-cover ${crop}`}
                      alt={heroImage.alt}
                      loading={index < 2 ? 'eager' : 'lazy'}
                      fetchPriority={index === 0 ? 'high' : 'auto'}
                      decoding="async"
                    />
                  ) : null}
                  <Kicker>{categoryLabel(category, lang)}</Kicker>
                  <h2
                    id={`story-${slug}`}
                    className={`headline w-full text-pretty leading-tight wrap-anywhere text-ink group-hover:text-accent ${heading}`}
                  >
                    {title}
                  </h2>
                  {lead ? (
                    <span
                      className={`font-label text-sm font-semibold text-accent ${single ? '' : 'sm:hidden'}`}
                    >
                      {t('openStory')} <span aria-hidden="true">→</span>
                    </span>
                  ) : null}
                </LocaleLink>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
