import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  NEWSLETTER_BRIEFINGS,
  NEWSLETTER_SEND_HOURS,
  telegramChannelFor,
  type PublicArticle,
} from '@gwj/shared-types';
import { NewsletterSignup } from '../../components/NewsletterSignup';
import { useEditionArticles } from '../../components/SiteRail';
import { EmailIcon, TelegramIcon } from '../../components/SocialIcons';
import { categoryLabel } from '../../lib/dictionary';
import { formatDate } from '../../lib/format';
import { isFresh } from '../../lib/homeOrder';
import { useLang } from '../../lib/i18n';
import { LocaleLink } from '../../lib/locale';
import { SITE_NAME } from '../../lib/pageMeta';
import { responsiveImage } from '../../lib/responsiveImage';
import { NEWSLETTERS_COPY } from './Newsletters.copy';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const SAMPLE_SIZES = '(min-width: 640px) 320px, 100vw';

/** A recent story from this edition, linked directly to the reporting. */
function StorySample({ story }: { story: PublicArticle }) {
  const { lang } = useLang();
  const [imageMode, setImageMode] = useState<'responsive' | 'original' | 'hidden'>('responsive');
  const photo = imageMode === 'hidden' ? null : story.heroImage;
  return (
    <article className="border border-rule bg-paper p-4 sm:p-5">
      <div className="border-b-3 border-double border-ink pb-2">
        <img
          src="/brand/masthead.png"
          width={1104}
          height={85}
          alt={SITE_NAME}
          className="h-auto w-full"
        />
      </div>
      <div className="my-2 flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="kicker">{categoryLabel(story.category, lang)}</span>
        {story.publishedAt ? (
          <time dateTime={story.publishedAt} className="font-label text-xs text-muted">
            {formatDate(story.publishedAt, lang)}
          </time>
        ) : null}
      </div>
      <LocaleLink
        to={`/article/${story.slug}`}
        className="group block"
        aria-labelledby="sample-headline"
      >
        {photo ? (
          <img
            {...responsiveImage(
              imageMode === 'original' ? { ...photo, variants: [] } : photo,
              SAMPLE_SIZES,
              640,
              360,
            )}
            alt={photo.alt}
            className="mb-3 aspect-video w-full object-cover"
            onError={({ currentTarget }) => {
              // A missing rendition need not cost us the original photograph.
              const failedVariant =
                currentTarget.currentSrc && currentTarget.currentSrc !== currentTarget.src;
              setImageMode(imageMode === 'responsive' && failedVariant ? 'original' : 'hidden');
            }}
          />
        ) : null}
        <h2
          id="sample-headline"
          className="headline text-xl leading-tight text-pretty group-hover:text-accent"
        >
          {story.title}
        </h2>
      </LocaleLink>
      {!photo && story.deck ? (
        <p className="mt-2 text-base leading-snug text-ink-soft">{story.deck}</p>
      ) : null}
    </article>
  );
}

export function Newsletters() {
  const { lang, t } = useLang();
  const telegram = telegramChannelFor(lang);
  const copy = NEWSLETTERS_COPY[lang];
  const [params, setParams] = useSearchParams();
  const evening = params.get('briefing') === 'evening';
  const briefing = evening ? 'evening' : 'morning';
  // Reuse the rail's edition query. The sample never blocks the sign-up.
  const edition = useEditionArticles(lang);
  const now = Date.now();
  const recent = edition.data?.data.filter((story) => isFresh(story, now)) ?? [];
  const story = recent.find((article) => article.heroImage) ?? recent[0];

  return (
    <div className="mx-auto max-w-3xl">
      <div className="grid items-center gap-6 py-4 sm:grid-cols-[1.1fr_1fr] sm:gap-8 sm:py-7">
        <div className={story || edition.isPending ? 'min-w-0' : 'sm:col-span-2 sm:max-w-xl'}>
          <p className="kicker flex items-center gap-2">
            <EmailIcon className="size-5 shrink-0" />
            {copy.frequency}
          </p>
          <h1 className="headline mt-3 text-4xl text-balance sm:text-[2.75rem]">
            {t(evening ? 'newsletterEveningHeading' : 'newsletterHeading')}
          </h1>
          <fieldset className="mt-4 border-y border-rule py-2 font-label">
            <legend className="pr-2 text-xs font-semibold text-muted">
              {copy.choose} · {copy.city}
            </legend>
            {NEWSLETTER_BRIEFINGS.map((slot) => (
              <label
                key={slot}
                className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold"
              >
                <input
                  type="radio"
                  name="briefing"
                  value={slot}
                  checked={briefing === slot}
                  className="size-4 accent-accent"
                  onChange={() => {
                    const next = new URLSearchParams(params);
                    next.set('briefing', slot);
                    setParams(next, { replace: true, preventScrollReset: true });
                  }}
                />
                {t(slot === 'evening' ? 'newsletterEveningHeading' : 'newsletterHeading')}
                <span className="ml-auto tabular-nums">
                  {String(NEWSLETTER_SEND_HOURS[slot]).padStart(2, '0')}:00
                </span>
              </label>
            ))}
          </fieldset>
          <p className="mt-4 text-lg leading-snug text-pretty text-ink-soft">
            {evening ? copy.eveningIntro : copy.intro}
          </p>
          <NewsletterSignup formOnly briefing={briefing} className="mt-5" />
          <a
            href={`${API_BASE_URL}/api/newsletter/preview?language=${lang}&briefing=${briefing}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex min-h-11 items-center gap-2 font-label text-sm font-semibold hover:text-accent"
          >
            <span className="underline underline-offset-4">{copy.sample}</span>
            <svg
              viewBox="0 0 16 16"
              className="size-4 shrink-0"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path d="M3 13 13 3M4 3h9v9" />
            </svg>
            <span className="sr-only"> ({copy.newTab})</span>
          </a>
        </div>
        {story ? <StorySample key={story.heroImage?.url ?? story.id} story={story} /> : null}
      </div>
      <section className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t-3 border-double border-ink pt-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="headline text-2xl">{t('followOnTelegram')}</h2>
          <p className="mt-2 text-base leading-snug text-ink-soft">{copy.telegram}</p>
        </div>
        <a
          href={telegram.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 max-w-full items-center gap-2 border border-ink px-4 py-2 font-label text-sm font-semibold hover:bg-ink hover:text-paper"
        >
          <TelegramIcon className="size-5 shrink-0" />
          {telegram.handle}
          <span className="sr-only"> ({copy.newTab})</span>
        </a>
      </section>
      <div className="mt-5 flex flex-wrap gap-x-6 border-t border-rule py-3 font-label text-sm font-semibold text-accent underline-offset-4">
        <LocaleLink to="/subscribe" className="py-2 hover:underline">
          {t('subscribe')}
        </LocaleLink>
        <LocaleLink to="/rss" className="py-2 hover:underline">
          {t('rssFeeds')}
        </LocaleLink>
      </div>
    </div>
  );
}
