import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Article } from '@gwj/shared-types';
import { getArticleCard } from '../../lib/api';

interface SocialCardProps {
  article: Article;
  token: string;
}

export function SocialCardPanel({ article, token }: SocialCardProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="label border border-ink px-3 py-2 text-[0.6875rem] text-ink hover:border-accent hover:text-accent"
        >
          {open ? 'Hide social card' : 'Preview social card'}
        </button>
        <span className="text-[0.85rem] text-ink-soft">
          Instagram &amp; Threads · 1080 × 1350 JPEG
        </span>
      </div>
      {open ? <SocialCardPreview article={article} token={token} /> : null}
    </div>
  );
}

function SocialCardPreview({ article, token }: SocialCardProps) {
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'social-card', article.id, article.updatedAt],
    queryFn: ({ signal }) => getArticleCard(token, article.id, signal),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const [url, setUrl] = useState<string>();

  // Reuse the exact preview bytes for download, then release the private URL on close or edit.
  useEffect(() => {
    if (!data) return;
    const objectUrl = URL.createObjectURL(data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [data]);

  if (error && !isFetching) {
    return (
      <p role="alert" className="text-[0.85rem] text-accent">
        {error.message}{' '}
        <button type="button" className="underline" onClick={() => void refetch()}>
          Try again
        </button>
      </p>
    );
  }
  if (!url)
    return (
      <p role="status" className="text-[0.85rem] text-ink-soft">
        Preparing preview…
      </p>
    );
  return (
    <>
      <img
        src={url}
        alt={`Social card: ${article.title}`}
        width={1080}
        height={1350}
        className="h-auto w-full max-w-xs"
      />
      <a
        href={url}
        download={`gwj-${article.slug}.jpg`}
        className="label bg-ink px-3 py-2 text-[0.6875rem] text-paper hover:bg-accent"
      >
        Download JPEG
      </a>
    </>
  );
}
