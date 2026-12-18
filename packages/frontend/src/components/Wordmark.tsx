import { SITE_NAME } from '../lib/pageMeta';

/** Reserve the exact SVG aspect ratio before the artwork arrives. */
export function Wordmark({ priority = false }: { priority?: boolean }) {
  return (
    <img
      src="/brand/masthead.svg"
      alt={SITE_NAME}
      width={4044}
      height={310}
      fetchPriority={priority ? 'high' : 'auto'}
      className="block h-auto w-full"
    />
  );
}
