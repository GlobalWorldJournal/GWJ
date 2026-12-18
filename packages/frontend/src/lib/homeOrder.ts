import type { Article } from '@gwj/shared-types';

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

export const OPENING_SIZE = 4;
export const BRIEF_COUNT = 5;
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
