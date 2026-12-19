import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Article } from '@gwj/shared-types';
import { getStoryChanges } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useLang } from '../lib/i18n';

const copy = {
  en: {
    title: 'Recent edits',
    headline: 'Headline or summary',
    body: 'Text',
    photo: 'Photo or caption',
    original: 'First published',
  },
  es: {
    title: 'Cambios recientes',
    headline: 'Titular o resumen',
    body: 'Texto',
    photo: 'Foto o pie de foto',
    original: 'Primera publicación',
  },
  fr: {
    title: 'Modifications récentes',
    headline: 'Titre ou résumé',
    body: 'Texte',
    photo: 'Photo ou légende',
    original: 'Première publication',
  },
};
export function StoryChanges({ article }: { article: Article }) {
  const [open, setOpen] = useState(false);
  const { lang, t } = useLang();
  const labels = copy[lang];
  const { data, isError, isPending } = useQuery({
    queryKey: ['storyChanges', article.slug, article.updatedAt],
    queryFn: ({ signal }) => getStoryChanges(article.slug, signal),
    enabled: open,
  });
  const original = article.firstPublishedAt ?? article.publishedAt;
  if (!original || Date.parse(original) >= Date.parse(article.updatedAt)) return null;
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mt-5 border-t border-rule pt-3 font-label text-sm"
    >
      <summary className="cursor-pointer font-semibold">{labels.title}</summary>
      {isError ? <p role="status">{t('loadingError')}</p> : null}
      <ol className="mt-2 divide-y divide-rule text-ink-soft" aria-busy={isPending}>
        {data?.data.map((edit) => (
          <li key={edit.at + edit.fields.join()} className="py-2">
            <time dateTime={edit.at}>{formatDateTime(edit.at, lang)}</time> ·{' '}
            {edit.fields.map((field) => labels[field]).join(', ')}
          </li>
        ))}
        <li className="py-2">
          <time dateTime={original}>{formatDateTime(original, lang)}</time> · {labels.original}
        </li>
      </ol>
    </details>
  );
}
