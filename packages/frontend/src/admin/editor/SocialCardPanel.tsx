import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Article } from '@gwj/shared-types';
import { getArticleCard, type SocialCardFormat } from '../../lib/api';
import { ReelExport } from './ReelExport';

interface SocialCardProps {
  article: Article;
  token: string;
}

const modes = ['Feed', 'Story', 'Carousel', 'Reel'] as const;
type Mode = (typeof modes)[number];
const options = {
  Feed: ['feed'],
  Story: ['story'],
  Carousel: ['slide-1', 'slide-2', 'slide-3'],
} as const satisfies Record<Exclude<Mode, 'Reel'>, readonly SocialCardFormat[]>;

export function SocialCardPanel({ article, token }: SocialCardProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('Feed');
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
        <span className="text-[0.85rem] text-ink-soft">Feed, Story, carousel and Reel</span>
      </div>
      {open && (
        <div className="w-full min-w-0 space-y-4">
          <fieldset
            aria-label="Preview format"
            className="flex flex-wrap gap-1 border-b border-rule"
          >
            {modes.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={mode === name}
                onClick={() => setMode(name)}
                className="label px-3 py-2 text-[0.6875rem] text-ink hover:text-accent aria-pressed:bg-ink aria-pressed:text-paper"
              >
                {name}
              </button>
            ))}
          </fieldset>
          <p className="text-[0.85rem] text-ink-soft">
            Private preview of the saved version. Downloads never publish a post.
            {mode !== 'Feed' &&
              ' Check the story appears on the Instagram bio page before sharing.'}
          </p>
          {mode === 'Reel' ? (
            <ReelExport article={article} token={token} />
          ) : (
            <div
              className={mode === 'Carousel' ? 'grid grid-cols-1 gap-4 sm:grid-cols-3' : 'max-w-xs'}
            >
              {options[mode].map((format) => (
                <SocialCardPreview key={format} article={article} token={token} format={format} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SocialCardPreview({
  article,
  token,
  format,
}: SocialCardProps & { format: SocialCardFormat }) {
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'social-card', article.id, article.updatedAt, format],
    queryFn: ({ signal }) => getArticleCard(token, article.id, signal, format, article.updatedAt),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const [url, setUrl] = useState<string>();
  const height = format === 'story' ? 1920 : 1350;
  const label =
    format === 'feed'
      ? 'Social card'
      : format === 'story'
        ? 'Instagram Story'
        : `Slide ${format.slice(-1)}`;

  useEffect(() => {
    if (!data) return;
    const objectUrl = URL.createObjectURL(data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [data]);

  if (error && !isFetching) {
    return (
      <p role="alert" className="text-[0.85rem] text-accent">
        {label} · {error.message}{' '}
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
    <figure className="min-w-0 space-y-2">
      <img
        src={url}
        alt={`${label}: ${article.title}`}
        width={1080}
        height={height}
        className="h-auto w-full max-w-xs"
      />
      <figcaption className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
        <a
          href={url}
          download={`gwj-${article.slug}${format === 'feed' ? '' : `-${format}`}.jpg`}
          className="label bg-ink px-3 py-2 text-[0.6875rem] text-paper hover:bg-accent"
        >
          {format.startsWith('slide-') ? `Download slide ${format.slice(-1)}` : 'Download JPEG'}
        </a>
        1080 × {height}
      </figcaption>
    </figure>
  );
}
