import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  articlePublicUrl,
  NEWSLETTER_TIME_ZONES,
  SLUG_PATTERN,
  type PublicArticle,
} from '@gwj/shared-types';
import { getArticles } from '../lib/api';
import { readerSiteUrl } from '../lib/usePageMeta';

const DAY_MS = 24 * 60 * 60_000;
const REVIEW_MS = 15 * 60_000;
const POOL = 30;
const MIN_ITEMS = 3;
const MAX_ITEMS = 5;
const MESSAGE_LIMIT = 4096;
const editions = {
  en: { heading: 'GWJ Briefing · Last 24 hours', corrected: 'Corrected' },
  es: { heading: 'GWJ Briefing · Últimas 24 horas', corrected: 'Con corrección' },
};
type Edition = keyof typeof editions;

/** Prefer one recent article per section, then fill in time order. Keep a whole
 * title and link together and hold back an issue with too little fresh news. */
function telegramDigest(
  articles: readonly PublicArticle[],
  language: Edition,
  now: number,
  domain: string,
) {
  const copy = editions[language];
  const date = new Intl.DateTimeFormat(language, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: NEWSLETTER_TIME_ZONES[language],
  }).format(now);
  const parts = [`${copy.heading}\n${date}`];
  const stories = articles
    .flatMap((article) => {
      const at = Date.parse(article.firstPublishedAt ?? article.publishedAt ?? '');
      if (
        article.language !== language ||
        article.status !== 'published' ||
        !article.publishedAt ||
        !SLUG_PATTERN.test(article.slug) ||
        !(at > now - DAY_MS && at <= now)
      )
        return [];
      return [{ article, at }];
    })
    .sort((a, b) => b.at - a.at);
  const sections = new Set<string>();
  const groups = new Set<string>();
  let expires = now + REVIEW_MS;
  for (const diverse of [true, false]) {
    for (const { article, at } of stories) {
      if (groups.size === MAX_ITEMS) break;
      const group = article.translationGroupId ?? article.id;
      if (groups.has(group) || (diverse && sections.has(article.category))) continue;
      const title = article.title.trim().replace(/\s+/gu, ' ');
      if (!title) continue;
      const headline = article.corrections?.length ? `${copy.corrected} — ${title}` : title;
      const url = articlePublicUrl(domain, language, article.slug);
      const part = `${groups.size + 1}. ${headline}\n${url}?utm_source=telegram&utm_medium=digest`;
      if ([...parts, part].join('\n\n').length > MESSAGE_LIMIT) continue;
      parts.push(part);
      groups.add(group);
      sections.add(article.category);
      expires = Math.min(expires, at + DAY_MS);
    }
  }
  return groups.size < MIN_ITEMS ? null : { text: parts.join('\n\n'), expires };
}

function Issue({ language }: { language: Edition }) {
  const issue = useQuery({
    queryKey: ['admin', 'telegram-digest', language],
    queryFn: async ({ signal }) => {
      const { data } = await getArticles({ language, sort: 'latest', limit: POOL }, signal);
      return telegramDigest(data, language, Date.now(), new URL(readerSiteUrl()).host);
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [expiredAt, setExpiredAt] = useState(0);
  const draft = issue.data;
  useEffect(() => {
    if (!draft) return;
    const timer = window.setTimeout(
      () => setExpiredAt(draft.expires),
      Math.max(0, draft.expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [draft]);

  return (
    <div className="space-y-2">
      <button
        type="button"
        className="font-semibold underline underline-offset-4"
        disabled={issue.isFetching}
        onClick={() => void issue.refetch()}
      >
        Refresh digest
      </button>
      {issue.isFetching ? (
        <p role="status">Preparing digest…</p>
      ) : issue.isError ? (
        <p role="alert">Unable to prepare the digest. Refresh to try again.</p>
      ) : !draft ? (
        <p>At least {MIN_ITEMS} recent stories are required for a digest.</p>
      ) : expiredAt >= draft.expires ? (
        <p role="status">Draft expired. Refresh to check the latest stories.</p>
      ) : (
        <>
          <p
            lang={language}
            className="max-h-60 overflow-y-auto border-y border-rule py-2 font-body text-sm break-words whitespace-pre-wrap"
          >
            {draft.text}
          </p>
          <a
            download={`gwj-telegram-${language}.txt`}
            href={`data:text/plain;charset=utf-8,${encodeURIComponent(draft.text.replace(/\p{Cs}/gu, '�'))}`}
            onClick={(event) => {
              if (Date.now() >= draft.expires) {
                event.preventDefault();
                setExpiredAt(draft.expires);
              }
            }}
            className="inline-block bg-ink px-3 py-2 font-semibold text-paper hover:bg-accent"
          >
            Download Telegram digest
          </a>
        </>
      )}
    </div>
  );
}

export function TelegramDigest() {
  const [edition, setEdition] = useState<Edition | null>(null);
  return (
    <div className="mt-4 space-y-2 border-t border-rule pt-3">
      <h3 className="font-semibold">Telegram daily digest</h3>
      <p className="text-ink-soft">
        Prepare a private draft from the last 24 hours. Check the headlines and links before
        sharing. This does not send an alert.
      </p>
      <div className="flex gap-2">
        {(['en', 'es'] as const).map((language) => (
          <button
            key={language}
            type="button"
            aria-pressed={language === edition}
            className="border border-ink px-3 py-1.5 aria-pressed:bg-ink aria-pressed:text-paper"
            onClick={() => setEdition(language === edition ? null : language)}
          >
            {language === 'en' ? 'English digest' : 'Resumen en español'}
          </button>
        ))}
      </div>
      {edition && <Issue key={edition} language={edition} />}
    </div>
  );
}
