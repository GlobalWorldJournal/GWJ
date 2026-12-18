import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CATEGORIES,
  categorySlug,
  type Article,
  type Category,
  type Language,
} from '@gwj/shared-types';
import { getArticles } from '../lib/api';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { categoryLabel } from '../lib/dictionary';
import { homeMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';
import { ArticleCard } from '../components/ArticleCard';
import { AdSlot } from '../components/AdSlot';
import { NewsletterSignup } from '../components/NewsletterSignup';
import { BalancedColumns, type BalancedItem } from '../components/BalancedColumns';
import { MostPopular } from '../components/MostPopular';
import { WhatsNews } from '../components/WhatsNews';
import { mostPopularRail, usePopularArticles } from '../lib/popular';
import { StatusMessage } from '../components/StatusMessage';
import { HomeSkeleton } from '../components/Skeletons';

/** Refetch while the tab is open: the newsroom publishes every few minutes, and the
 * global query client's refetchOnWindowFocus is off, so without this the front page
 * never changes until the reader manually reloads. */
const HOME_REFETCH_MS = 3 * 60_000;

/** Stories in the Most Popular rail. */
const POPULAR_SIZE = 6;

function useHomeArticles(lang: Language) {
  return useQuery({
    queryKey: ['articles', 'home', lang],
    // 'latest' (date order), not the API's default 'editorial' (featured first):
    // the default let old, highly-featured seed articles dominate the fetched
    // page, especially in English (169 articles total, most of them old seed
    // data) — isFresh/sortForHome below can't surface what was never fetched.
    queryFn: ({ signal }) => getArticles({ language: lang, limit: 50, sort: 'latest' }, signal),
    refetchInterval: HOME_REFETCH_MS,
  });
}

// Eufesio assigns a different rank to each published edition. Limit the
// advantage of any manual or automatic rank to four hours, even for old seeds.
// Apply this only to the edition's recent pool, never to the chronological feed.
const PRIORITY_STEP_MS = 2 * 60 * 60 * 1000;
const MAX_PRIORITY = 2;

function publicationTime(article: Article): number {
  return Date.parse(article.publishedAt ?? article.createdAt);
}

function homeScore(article: Article): number {
  return publicationTime(article) + Math.min(MAX_PRIORITY, article.featured) * PRIORITY_STEP_MS;
}

export function sortForHome(articles: Article[]): Article[] {
  return [...articles].sort(
    (a, b) =>
      homeScore(b) - homeScore(a) ||
      publicationTime(b) - publicationTime(a) ||
      b.featured - a.featured,
  );
}

const OPENING_SIZE = 4;
const BRIEF_COUNT = 5;
const RECENT_NEWS_MS = 24 * 60 * 60 * 1000;
const MATCHING_WORDS = 4;

function headlineWords(title: string): string[] {
  return title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function repeatsHeadline(a: Article, b: Article): boolean {
  if (a.category !== b.category || a.language !== b.language) return false;
  const left = headlineWords(a.title);
  const right = headlineWords(b.title);
  if (left.length && left.join(' ') === right.join(' ')) return true;
  // A similar predicate about two different people is still two separate stories.
  const subject = a.tags[0];
  if (!subject || subject !== b.tags[0]) return false;
  const topic = headlineWords(subject);
  const count = Math.max(MATCHING_WORDS, topic.length + 2);
  const start = left.slice(0, count);
  return (
    start.length === count &&
    start.every((word, i) => word === right[i]) &&
    topic.length > 0 &&
    topic.every((word) => start.includes(word))
  );
}

/** At most one unranked repeat moves into the first brief. Keep the lead and
 * all ranked opening stories in place. Sections and chronological feeds use
 * their own, unchanged ordering. */
export function spaceHeadlines(news: Article[], now: number): Article[] {
  const opening = news.slice(0, OPENING_SIZE);
  const repeat = opening.find(
    (story, index) =>
      story.featured === 0 &&
      opening.slice(0, index).some((other) => repeatsHeadline(story, other)),
  );
  if (!repeat) return news;
  const briefs = news.slice(OPENING_SIZE, OPENING_SIZE + BRIEF_COUNT);
  const replacement = briefs.find((story) => {
    if (story.language !== repeat.language || now - publicationTime(story) > RECENT_NEWS_MS) {
      return false;
    }
    const topic = story.tags[0];
    return !opening.some(
      (other) => repeatsHeadline(story, other) || (topic && other.tags.includes(topic)),
    );
  });
  if (!replacement) return news;
  return [
    ...opening.filter((story) => story !== repeat),
    replacement,
    repeat,
    ...news.slice(OPENING_SIZE).filter((story) => story !== replacement),
  ];
}

/** A section's sparse old stories read as a neglected paper, not "more of the best":
 * a rail or band only shows what's genuinely current, even if that means showing
 * fewer than its usual count, or nothing at all. */
const FRONT_PAGE_WINDOW_MS = 7 * 86_400_000;

export function isFresh(article: Article, now: number): boolean {
  return now - Date.parse(article.publishedAt ?? article.createdAt) <= FRONT_PAGE_WINDOW_MS;
}

export function Home() {
  const { lang, t } = useLang();
  const { data, isPending, isError } = useHomeArticles(lang);
  const popular = usePopularArticles(lang, POPULAR_SIZE);
  usePageMeta(homeMeta(lang));

  if (isPending) {
    return <HomeSkeleton />;
  }
  if (isError) {
    return <StatusMessage title={t('loadingError')} detail={t('tryAgain')} />;
  }

  const all = sortForHome(data.data);
  if (all.length === 0) {
    return <StatusMessage title={t('noStories')} />;
  }

  const now = Date.now();
  const opinion = all.filter((a) => a.category === 'Opinion' && isFresh(a, now));
  const news = spaceHeadlines(
    all.filter((a) => a.category !== 'Opinion'),
    now,
  );

  const lead = news[0] ?? all[0];
  if (!lead) {
    return <StatusMessage title={t('noStories')} />;
  }
  const rest = news.filter((a) => a.id !== lead.id);
  const stackSize = OPENING_SIZE - 1;
  const leftStack = rest.slice(0, stackSize);
  const briefs = rest.slice(stackSize, stackSize + BRIEF_COUNT);
  const leadBullets = rest.slice(stackSize + BRIEF_COUNT, 12);
  const centerMore = rest.slice(12, 16); // fills the center column below the lead
  // The most read stories, topped up with current ones only (like every rail).
  const mostPopular = mostPopularRail(
    popular.data?.data ?? [],
    all.filter((a) => isFresh(a, now)),
    POPULAR_SIZE,
  );

  return (
    <div>
      {/* Put the lead first in reading order. Both desktop rails span the
          headline and the continuation, leaving the centre column intact. */}
      <section className="front-grid wrap-anywhere lg:grid-rows-[auto_1fr]">
        <div className="lg:col-start-2 lg:row-start-1 lg:border-l lg:border-rule lg:pl-4">
          <ArticleCard article={lead} variant="lead" showImage showDeck showByline priority />
        </div>

        {/* Rules between stories belong to the stack. The briefs own their heading rule. */}
        <div className="flex min-w-0 flex-col gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <div className="flex flex-col divide-y divide-rule empty:hidden">
            {leftStack.map((article, i) => (
              <div key={article.id} className="py-3 first:pt-0 last:pb-0">
                <ArticleCard
                  article={article}
                  variant="feature"
                  showImage={i === 0 && Boolean(article.heroImage)}
                  showDeck={i === 0}
                  showByline={false}
                />
              </div>
            ))}
          </div>
          <WhatsNews articles={briefs} />
          <AdSlot variant="inline" />
        </div>

        {/* The next stories follow the briefs on small screens. */}
        <div className="max-lg:empty:hidden lg:col-start-2 lg:row-start-2 lg:border-l lg:border-rule lg:pl-4">
          {leadBullets.length > 0 ? (
            <ul className="flex flex-col divide-y divide-rule border-t border-rule lg:mt-4">
              {leadBullets.map((article) => (
                <li key={article.id} className="py-2.5 last:pb-0">
                  <LocaleLink
                    to={`/article/${article.slug}`}
                    className="group flex flex-col items-start gap-1 sm:flex-row sm:gap-2 font-body text-[0.95rem] font-semibold leading-snug text-ink transition-colors hover:text-accent"
                  >
                    {/* Fixed width, not just shrink-0: a kicker's own text length
                        ("Tech" vs. "Commentary") otherwise pushes each row's title
                        to a different start position, breaking the column's
                        alignment. Wide enough that real kickers ("Commentary",
                        "World Cup", ~10-11 chars) fit on one line; a longer one
                        still wraps onto a second rather than being cut off. */}
                    <span className="label sm:w-28 shrink-0 text-[0.6875rem] font-bold wrap-anywhere text-accent">
                      {article.kicker?.trim() || categoryLabel(article.category, lang)}
                    </span>
                    <span>{article.title}</span>
                  </LocaleLink>
                </li>
              ))}
            </ul>
          ) : null}
          {centerMore.length > 0 ? (
            <div className="mt-4 grid grid-cols-1 gap-5 border-t border-rule pt-4 sm:grid-cols-2">
              {centerMore.map((article) => (
                <ArticleCard
                  key={article.id}
                  article={article}
                  variant="standard"
                  showDeck={false}
                  showImage={Boolean(article.heroImage)}
                  showByline={false}
                />
              ))}
            </div>
          ) : null}
        </div>

        {/* RIGHT — Opinion rail + Most Popular + ad (fills the column) */}
        <div className="flex min-w-0 flex-col gap-5 lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:border-l lg:border-rule lg:pl-4">
          <OpinionRail articles={opinion} title={t('opinion')} />
          <MostPopular articles={mostPopular} title={t('mostPopular')} />
          <AdSlot variant="mrec" sticky />
        </div>
      </section>

      <NewsletterSignup className="mt-6 border-t border-ink pt-5" />

      {/* SECTION BANDS — load more on scroll, like WSJ's front page */}
      <SectionBands articles={all} lang={lang} t={t} />
    </div>
  );
}

type Translate = (key: string, vars?: Record<string, string>) => string;

/** Section bands that reveal progressively as the reader scrolls (infinite-scroll feel). */
function SectionBands({
  articles,
  lang,
  t,
}: {
  articles: Article[];
  lang: Language;
  t: Translate;
}) {
  const now = Date.now();
  const fresh = articles.filter((a) => isFresh(a, now));
  const sections = CATEGORIES.filter((c) => c !== 'Opinion').filter((c) =>
    fresh.some((a) => a.category === c),
  );
  const STEP = 2;
  const [visible, setVisible] = useState(STEP);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || visible >= sections.length) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(sections.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible((v) => Math.min(v + STEP, sections.length));
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, sections.length]);

  if (sections.length === 0) return null;

  return (
    <div className="relative flex flex-col gap-6 [&:has(section)]:mt-6">
      {sections.slice(0, visible).map((category, idx) => {
        const inCategory = fresh.filter((a) => a.category === category).slice(0, SECTION_STORIES);
        return (
          <CategorySection
            key={category}
            name={category}
            fallback={inCategory}
            lang={lang}
            t={t}
            showAd={idx % 2 === 1}
          />
        );
      })}
      {visible < sections.length ? (
        <div ref={sentinelRef} aria-hidden className="absolute inset-x-0 bottom-0 h-px" />
      ) : null}
    </div>
  );
}

function OpinionRail({ articles, title }: { articles: Article[]; title: string }) {
  if (articles.length === 0) return null;
  return (
    <section className="border-t-3 border-ink pt-2 lg:border-t-0 lg:pt-0">
      <h2 className="headline mb-3 text-2xl text-ink">{title}</h2>
      <ul className="flex flex-col divide-y divide-rule">
        {articles.slice(0, 6).map((article) => (
          <li key={article.id} className="py-3 first:pt-0 last:pb-0">
            <LocaleLink to={`/article/${article.slug}`} className="group flex items-start gap-3">
              <span
                aria-hidden
                className="headline mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink/5 text-sm text-ink"
              >
                {article.author.charAt(0)}
              </span>
              <div>
                <p className="label text-[0.625rem] text-muted">{article.author}</p>
                <p className="font-body text-[0.95rem] font-semibold italic leading-snug text-ink transition-colors group-hover:text-accent">
                  {article.title}
                </p>
              </div>
            </LocaleLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Stories a section can show: enough to fill three columns of a busy desk. */
const SECTION_STORIES = 9;
/** Fewer than this cannot fill three columns, so the band is left out. */
const SECTION_MIN_STORIES = 3;

function CategorySection({
  name,
  showAd,
  fallback,
  lang,
  t,
}: {
  name: Category;
  showAd: boolean;
  /** What the home feed already holds for this section: shown at once, then replaced by the section's own latest. */
  fallback: Article[];
  lang: Language;
  t: Translate;
}) {
  // The home feed is the newest stories across every section, so a busy desk
  // (Politics) crowds the rest out of it and a quiet one is left with a few
  // stories and gaps in its band; each section asks for its own latest.
  const { data } = useQuery({
    queryKey: ['articles', 'home-section', lang, name],
    queryFn: ({ signal }) =>
      getArticles(
        { category: name, language: lang, limit: SECTION_STORIES, sort: 'latest' },
        signal,
      ),
    refetchInterval: HOME_REFETCH_MS,
  });
  const now = Date.now();
  const ownAll = data ? sortForHome(data.data) : [];
  const own = ownAll.filter((a) => isFresh(a, now));
  // A quiet desk is topped up with its older stories rather than left with a
  // half-empty band: fresh ones lead, so the band still reads as current.
  const topped =
    own.length >= SECTION_MIN_STORIES ? own : [...own, ...ownAll.filter((a) => !isFresh(a, now))];
  const articles = topped.length > fallback.length ? topped : fallback;
  if (articles.length < SECTION_MIN_STORIES) return null;

  // Varied card types per band, like WSJ: a photo-led lead, a text story with a
  // dek, and a thumbnail list of the rest. BalancedColumns levels the three
  // columns by measured height, so the band never ends with a gap.
  const label = categoryLabel(name, lang);
  const items: BalancedItem[] = articles.map((article, index) => ({
    key: article.id,
    node:
      index < 2 ? (
        <ArticleCard
          article={article}
          variant="standard"
          showImage={index === 0 ? Boolean(article.heroImage) : undefined}
          showByline={false}
        />
      ) : (
        <ArticleCard
          article={article}
          variant="list"
          showImage={Boolean(article.heroImage)}
          showDeck={false}
          showByline={false}
        />
      ),
  }));

  return (
    <>
      <section>
        <div className="mb-4 flex items-baseline justify-between gap-3 border-t-3 border-ink pt-2">
          <h2 className="headline text-2xl text-ink">{label}</h2>
          <LocaleLink
            to={`/${categorySlug(name)}`}
            className="label text-right text-[0.6875rem] text-accent transition-colors hover:text-ink"
          >
            {t('more', { x: label })}
          </LocaleLink>
        </div>
        <BalancedColumns items={items} />
      </section>
      {showAd ? <AdSlot variant="leaderboard" sticky={false} /> : null}
    </>
  );
}
