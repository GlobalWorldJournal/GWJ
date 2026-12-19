import { useMemo, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { SLUG_PATTERN, type Language, type PublicArticle } from '@gwj/shared-types';
import { articlesForEdition } from './readerEdition';

// Never cache the article body or send the reader's choices to the server.
// Stored links must also be safe after another script or tab has edited them.
const Bookmark = z.object({
  id: z.string().min(1),
  slug: z.string().regex(SLUG_PATTERN),
  title: z.string().min(1),
});
const Topic = z
  .string()
  .refine(
    (tag) =>
      tag.length > 0 &&
      tag.trim() === tag &&
      tag !== '.' &&
      tag !== '..' &&
      !/[\p{Cc}\p{Cs}]/u.test(tag),
  );
const Library = z.object({ saved: z.array(Bookmark), topics: z.array(Topic) });
type Library = z.infer<typeof Library>;
const EMPTY: Library = { saved: [], topics: [] };
const CHANGE = 'gwj:library-changed';

export function validTopics(tags: readonly string[]) {
  return Array.from(new Set(tags.filter((tag) => Topic.safeParse(tag).success)));
}

function snapshot(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function parse(raw: string | null | undefined): Library {
  if (!raw) return EMPTY;
  try {
    const result = Library.safeParse(JSON.parse(raw));
    return result.success ? result.data : EMPTY;
  } catch {
    return EMPTY;
  }
}

function subscribe(notify: () => void) {
  // Only other tabs receive the native storage event.
  window.addEventListener('storage', notify);
  window.addEventListener(CHANGE, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(CHANGE, notify);
  };
}

export function useReaderLibrary(lang: Language) {
  const key = `gwj:library:v1:${lang}`;
  const raw = useSyncExternalStore(subscribe, () => snapshot(key));
  const library = useMemo(() => parse(raw), [raw]);
  const [writeError, setWriteError] = useState(false);

  function change(update: (current: Library) => Library) {
    try {
      const next = Library.parse(update(parse(window.localStorage.getItem(key))));
      if (next.saved.length || next.topics.length) {
        window.localStorage.setItem(key, JSON.stringify(next));
      } else {
        window.localStorage.removeItem(key);
      }
      setWriteError(false);
      window.dispatchEvent(new Event(CHANGE));
    } catch {
      // Never claim a successful save on a blocked or over-quota device.
      setWriteError(true);
    }
  }

  function toggleSaved({ id, slug, title }: z.infer<typeof Bookmark>) {
    change(({ saved, topics }) => ({
      topics,
      saved: saved.some((item) => item.id === id)
        ? saved.filter((item) => item.id !== id)
        : [{ id, slug, title }, ...saved],
    }));
  }
  function toggleTopic(tag: string) {
    change(({ saved, topics }) => ({
      saved,
      topics: topics.includes(tag) ? topics.filter((item) => item !== tag) : [tag, ...topics],
    }));
  }

  return { ...library, toggleSaved, toggleTopic, unavailable: writeError || raw === undefined };
}

export function libraryFeed(
  pool: readonly PublicArticle[],
  topics: readonly string[],
  language: Language,
) {
  const labels = new Set(topics.map((tag) => tag.normalize('NFC').toLocaleLowerCase(language)));
  return articlesForEdition(pool, language).filter(
    (story) =>
      SLUG_PATTERN.test(story.slug) &&
      story.tags.some((tag) => labels.has(tag.trim().normalize('NFC').toLocaleLowerCase(language))),
  );
}
