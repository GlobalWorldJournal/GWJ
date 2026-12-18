import { writerAvatarPath, type Writer } from '@gwj/shared-types';
import { writerPortraitUrl } from '../lib/format';

export function WriterPortrait({ writer, profile = false }: { writer: Writer; profile?: boolean }) {
  const size = profile ? 96 : 40;
  const frame = profile ? 'mx-auto mb-3 h-24 w-24' : 'h-10 w-10 shrink-0';
  if (writer.edition === 'es') {
    // These profiles have no portrait on the CDN. The adjacent heading
    // or byline already names the writer for screen readers.
    const words = writer.name.trim().split(/\s+/);
    const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
      .map((word) => word?.charAt(0))
      .join('')
      .toUpperCase();
    return (
      <span
        aria-hidden="true"
        className={
          frame +
          ' grid place-items-center rounded-full border border-ink bg-paper font-headline font-bold tracking-tight text-ink ' +
          (profile ? 'border-double border-4 text-4xl' : 'text-base')
        }
      >
        {initials}
      </span>
    );
  }
  const portrait = writerPortraitUrl(writerAvatarPath(writer.name));
  return portrait ? (
    <img
      src={portrait}
      alt=""
      width={size}
      height={size}
      loading={profile ? undefined : 'lazy'}
      className={frame + ' rounded-full object-cover'}
    />
  ) : null;
}
