import type { Language, PublicArticle } from '@gwj/shared-types';

/** Guard the reader's lists before caching, ranking or building links.
 * An out-of-edition item linked under the current prefix would send a
 * reader back to the other edition when the article canonicalizes. */
export function articlesForEdition(articles: readonly PublicArticle[], language: Language) {
  return articles.filter((story) => story.status === 'published' && story.language === language);
}
