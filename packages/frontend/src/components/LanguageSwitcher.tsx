import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  SUPPORTED_LANGUAGES,
  LANGUAGE_NAMES,
  isLanguage,
  type Language,
  type PublicArticle,
} from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { localizePath, stripLocale } from '../lib/locale';
import { getArticle } from '../lib/api';
import { indexEditions } from '../lib/authorProfiles';

const ARTICLE_PATH = /^\/article\/([^/]+)\/?$/;

/**
 * Where switching to `next` should go. On an article: that story's edition in
 * `next` when one is published, otherwise `next`'s front page (an article is a
 * single-language document, so there is no "same page" in another edition).
 * Profiles stay on the same writer when available. Preserve the query and
 * hash only when staying on the same page.
 */
function switchTarget(
  next: Language,
  pathname: string,
  suffix: string,
  article: PublicArticle | undefined,
): string {
  const editionRelative = stripLocale(pathname);
  if (!ARTICLE_PATH.test(editionRelative)) {
    return indexEditions(editionRelative).includes(next)
      ? localizePath(next, editionRelative) + suffix
      : localizePath(next, '/');
  }
  const edition = article?.translations?.find(
    (t) => t.language === next && t.status === 'published',
  );
  return edition ? localizePath(next, `/article/${edition.slug}`) : localizePath(next, '/');
}

/** Accessible edition (language) picker. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const location = useLocation();
  const slug = ARTICLE_PATH.exec(stripLocale(location.pathname))?.[1];

  // The article page's own query (same key), read from the cache: no extra request.
  const { data: article } = useQuery({
    queryKey: ['article', slug],
    queryFn: ({ signal }) => getArticle(slug ?? '', signal),
    enabled: Boolean(slug),
  });

  const target = (next: Language) =>
    switchTarget(next, location.pathname, location.search + location.hash, article);

  return (
    <div className={className}>
      <nav aria-label={t('language')} className="hidden items-center gap-4 sm:flex">
        {SUPPORTED_LANGUAGES.map((code) =>
          code === lang ? (
            <span key={code} lang={code} aria-current="true" className="font-bold">
              {LANGUAGE_NAMES[code]}
            </span>
          ) : (
            <Link
              key={code}
              to={target(code)}
              lang={code}
              hrefLang={code}
              className="inline-flex min-h-9 items-center underline-offset-4 hover:underline"
            >
              {LANGUAGE_NAMES[code]}
            </Link>
          ),
        )}
      </nav>
      <label className="flex items-center sm:hidden">
        <span className="sr-only">{LANGUAGE_NAMES[lang]}</span>
        <select
          value={lang}
          onChange={(event) => {
            const next = event.target.value;
            if (!isLanguage(next) || next === lang) {
              return;
            }
            navigate(target(next));
          }}
          aria-label={t('language')}
          className="min-h-11 cursor-pointer bg-paper font-semibold text-ink"
        >
          {SUPPORTED_LANGUAGES.map((code) => (
            <option key={code} value={code} lang={code}>
              {LANGUAGE_NAMES[code]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
