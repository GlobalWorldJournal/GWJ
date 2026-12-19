import { useState } from 'react';
import {
  isCurrentLive,
  parseLiveHeading,
  productOf,
  splitSections,
  type Article,
} from '@gwj/shared-types';
import { ArticleBody } from './ArticleBody';
import { formatDateTime } from '../lib/format';
import { LocaleLink } from '../lib/locale';

const labels = {
  en: {
    live: 'Live',
    history: 'Coverage archive',
    latest: 'Latest first',
    oldest: 'Oldest first',
    sort: 'Update order',
    index: 'In this article',
    more: 'From the newsroom',
  },
  es: {
    live: 'En directo',
    history: 'Cobertura archivada',
    latest: 'Más recientes',
    oldest: 'Más antiguas',
    sort: 'Orden de las actualizaciones',
    index: 'En este artículo',
    more: 'Especiales de la redacción',
  },
  fr: {
    live: 'En direct',
    history: 'Archives du direct',
    latest: 'Plus récentes',
    oldest: 'Plus anciennes',
    sort: 'Ordre des actualités',
    index: 'Dans cet article',
    more: 'Les formats de la rédaction',
  },
};

export function EditorialStory({ article }: { article: Article }) {
  const [reverse, setReverse] = useState(false);
  const product = productOf(article.kicker);
  const lang = article.language;
  const copy = labels[lang];
  if (!product) return <ArticleBody markdown={article.body} />;
  const { intro, sections } = splitSections(article.body);
  if (
    !sections.length ||
    (product === 'GWJ Live' && sections.some((section) => !parseLiveHeading(section.title)))
  )
    return (
      <ArticleBody markdown={article.body} dataStory={product === 'GWJ Data'} language={lang} />
    );
  const indexed = sections.map((section, i) => ({ ...section, id: `section-${i + 1}` }));
  return (
    <>
      {intro ? <ArticleBody markdown={intro} /> : null}
      {product === 'GWJ Live' ? (
        <div className="my-5 flex flex-wrap items-center justify-between gap-3 border-y border-ink py-3">
          <strong className="label text-xs text-accent">
            {isCurrentLive(article) ? copy.live : copy.history}
          </strong>
          <select
            className="border border-rule bg-paper p-2 font-label text-sm"
            aria-label={copy.sort}
            value={reverse ? 'oldest' : 'latest'}
            onChange={(e) => setReverse(e.target.value === 'oldest')}
          >
            <option value="latest">{copy.latest}</option>
            <option value="oldest">{copy.oldest}</option>
          </select>
        </div>
      ) : (
        <nav aria-label={copy.index} className="my-5 border-y border-rule py-3 font-label text-sm">
          <span className="label text-xs text-ink-soft">{copy.index}</span>
          <ol className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
            {indexed.map((s, i) => (
              <li key={s.id}>
                <a className="hover:underline" href={`#${s.id}`}>
                  <b className="mr-1 text-accent">{i + 1}</b> {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {(reverse ? [...indexed].reverse() : indexed).map((s) => {
        const stamp = product === 'GWJ Live' ? parseLiveHeading(s.title) : null;
        return (
          <section
            key={s.id}
            id={s.id}
            className="my-6 scroll-mt-24 border-t border-rule pt-4 first:border-0"
          >
            {stamp ? (
              <time dateTime={stamp.at} className="label text-xs text-accent">
                {formatDateTime(stamp.at, lang)}
              </time>
            ) : null}
            <h2 className="headline mb-3 text-2xl text-ink">{stamp?.headline ?? s.title}</h2>
            <ArticleBody markdown={s.text} dataStory={product === 'GWJ Data'} language={lang} />
          </section>
        );
      })}
    </>
  );
}

export function EditorialShelf({ stories }: { stories: Article[] }) {
  const picks = new Map<string, Article>();
  for (const story of stories) {
    const product = productOf(story.kicker);
    if (product && !picks.has(product)) picks.set(product, story);
  }
  const first = picks.values().next().value;
  if (!first) return null;
  return (
    <section className="mt-6 border-t-3 border-ink pt-3">
      <h2 className="headline text-2xl">{labels[first.language].more}</h2>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[...picks.values()].map((story) => (
          <LocaleLink
            key={story.id}
            className="block border-t border-rule pt-2 hover:text-accent"
            to={`/article/${story.slug}`}
          >
            <span className="kicker block">{story.kicker}</span>
            <span className="headline mt-1 block text-xl">{story.title}</span>
            {story.deck ? (
              <span className="mt-1 block font-body text-sm text-ink-soft">{story.deck}</span>
            ) : null}
          </LocaleLink>
        ))}
      </div>
    </section>
  );
}
