import { useQuery } from '@tanstack/react-query';
import { Kicker } from '../components/Kicker';
import { Bar } from '../components/Skeletons';
import { getInstagramFeed } from '../lib/api';
import { categoryLabel } from '../lib/dictionary';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { responsiveImage } from '../lib/responsiveImage';

const GRID = 'grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8';
const IMAGE_SIZES = '(min-width: 1024px) 320px, (min-width: 640px) 33vw, 50vw';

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
        <div className={GRID}>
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
        <ul className={GRID}>
          {feed.data.data.map(({ slug, title, category, heroImage }, index) => (
            <li key={slug} className="min-w-0">
              <LocaleLink
                to={`/article/${slug}`}
                state={{ fromInstagram: true }}
                aria-labelledby={`story-${slug}`}
                className="group flex flex-col items-start gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                {heroImage ? (
                  <img
                    {...responsiveImage(heroImage, IMAGE_SIZES, 400, 500)}
                    className="mb-1 aspect-[4/5] h-auto w-full object-cover"
                    alt={heroImage.alt}
                    loading={index < 2 ? 'eager' : 'lazy'}
                    fetchPriority={index === 0 ? 'high' : 'auto'}
                    decoding="async"
                  />
                ) : null}
                <Kicker>{categoryLabel(category, lang)}</Kicker>
                <h2
                  id={`story-${slug}`}
                  className="headline w-full text-base leading-tight wrap-anywhere text-ink group-hover:text-accent sm:text-2xl"
                >
                  {title}
                </h2>
              </LocaleLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
