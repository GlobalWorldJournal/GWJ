import { SLUG_PATTERN, type PublicArticle } from '@gwj/shared-types';

export type StoryLink = Pick<
  PublicArticle,
  'id' | 'slug' | 'title' | 'language' | 'status' | 'tags' | 'category' | 'publishedAt'
>;

function normalize(text: string) {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Reuse the current edition's recent stories. A topic match is a complete
 * shared label, never a keyword guessed from the body or a partial match. */
export function relatedReading<T extends StoryLink>(story: StoryLink, pool: readonly T[]) {
  const tags = new Set(story.tags.map(normalize).filter(Boolean));
  const ids = new Set([story.id]);
  const slugs = new Set([story.slug]);
  const titles = new Set([normalize(story.title)]);
  const picks: { item: T; shared: number; section: number; time: number }[] = [];
  for (const item of pool) {
    if (
      item.language !== story.language ||
      item.status !== 'published' ||
      !SLUG_PATTERN.test(item.slug) ||
      ids.has(item.id) ||
      slugs.has(item.slug)
    )
      continue;
    const title = normalize(item.title);
    if (!title || titles.has(title)) continue;
    ids.add(item.id);
    slugs.add(item.slug);
    titles.add(title);
    const shared = new Set(item.tags.map(normalize).filter((tag) => tags.has(tag))).size;
    picks.push({
      item,
      shared,
      section: Number(story.category === item.category),
      time: item.publishedAt ? Date.parse(item.publishedAt) : 0,
    });
  }
  picks.sort((a, b) => b.shared - a.shared || b.section - a.section || b.time - a.time);
  const topics: T[] = [];
  const remaining: T[] = [];
  for (const { item, shared } of picks) {
    if (shared && topics.length < 3) topics.push(item);
    else remaining.push(item);
  }
  return { topics, remaining };
}
