import type { Article } from '@gwj/shared-types';
import { ArticleCard } from './ArticleCard';
import { Byline } from './Byline';

/** A single column of results with a small thumbnail and a rule between stories. */
export function StoryList({
  articles,
  showByline = false,
  showDeck = true,
}: {
  articles: readonly Article[];
  showByline?: boolean;
  showDeck?: boolean;
}) {
  return (
    <ul className="divide-y divide-rule">
      {articles.map((article) => (
        <li key={article.id} className="py-4 first:pt-0 last:pb-0">
          <ArticleCard
            article={article}
            variant="list"
            showImage={Boolean(article.heroImage)}
            showDeck={showDeck}
            showByline={false}
          />
          {showByline ? (
            <Byline
              className="mt-1.5"
              author={article.author}
              category={article.category}
              publishedAt={article.publishedAt}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
