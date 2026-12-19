import type { Article, HeroImage, Language } from '@gwj/shared-types';
import { articlePhotoUrl } from './articleCardService';
import type { ArticleService } from './articleService';

const DIGEST_MAX_STORIES = 8;
const CANDIDATE_COUNT = 24;
const LATEST_COUNT = 3;
const FRESH_MS = 36 * 60 * 60 * 1000;

/** Never turn a third-party URL in a story into a tracking pixel in a reader's inbox. */
function issuePhoto(article: Article, cdn: string): HeroImage | undefined {
  const hero = article.heroImage;
  const url = hero && articlePhotoUrl(hero.url, cdn);
  if (hero && url) {
    const variants = hero.variants?.filter((v) => articlePhotoUrl(v.url, cdn));
    return { ...hero, url, variants };
  }
  for (const match of article.body.matchAll(
    /!\[([^\]\n]*)\]\((https:\/\/[^\s)]+)(?:\s+"[^"\n]*")?\)/gu,
  )) {
    const image = match[2] && articlePhotoUrl(match[2], cdn);
    if (image) return { url: image, alt: match[1]?.trim() || article.title };
  }
  return undefined;
}

/** Keep the newest three, reserve room for other sections, then fill in recency order. */
function selectStories(stories: Article[]): Article[] {
  if (stories.length <= DIGEST_MAX_STORIES) return stories;
  const chosen = new Set(stories.slice(0, LATEST_COUNT));
  const sections = new Set([...chosen].map((a) => a.category));
  for (const story of stories) {
    if (chosen.size >= DIGEST_MAX_STORIES) break;
    if (sections.has(story.category)) continue;
    chosen.add(story);
    sections.add(story.category);
  }
  for (const story of stories) {
    if (chosen.size >= DIGEST_MAX_STORIES) break;
    chosen.add(story);
  }
  return stories.filter((a) => chosen.has(a));
}

/** Previews can still show a sample when all the news is older than 36 hours. */
export async function newsletterStories(
  articles: Pick<ArticleService, 'list'>,
  language: Language,
  cdn: string,
  now: Date,
  preview = false,
  since?: Date,
): Promise<Article[]> {
  const { data } = await articles.list({
    language,
    sort: 'latest',
    page: 1,
    limit: CANDIDATE_COUNT,
  });
  const published = data.filter(
    (a) => a.status === 'published' && a.language === language && a.publishedAt,
  );
  const fresh = published.filter(
    (a) =>
      a.publishedAt &&
      Date.parse(a.publishedAt) >= (since?.getTime() ?? now.getTime() - FRESH_MS) &&
      (!since || Date.parse(a.publishedAt) <= now.getTime()),
  );
  const stories = preview && !fresh.length ? published : fresh;
  return selectStories(stories).map((a) => ({ ...a, heroImage: issuePhoto(a, cdn) }));
}
