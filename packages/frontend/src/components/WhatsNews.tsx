import type { Article } from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';

interface WhatsNewsProps {
  articles: Article[];
  className?: string;
}

/** Front-page briefs share the same left edge and single rule as every other section. */
export function WhatsNews({ articles, className }: WhatsNewsProps) {
  const { t } = useLang();
  if (articles.length === 0) {
    return null;
  }

  return (
    <aside className={`border-t-3 border-ink pt-2 ${className ?? ''}`}>
      <h2 className="headline mb-3 text-2xl text-ink">{t('whatsNews')}</h2>
      <ul className="flex flex-col divide-y divide-rule">
        {articles.map((article) => (
          <li key={article.id} className="py-3 first:pt-0 last:pb-0">
            <LocaleLink to={`/article/${article.slug}`} className="group flex gap-2">
              <span aria-hidden className="text-[0.95rem] font-bold leading-snug text-accent">
                &bull;
              </span>
              <p className="font-body text-[0.95rem] font-semibold leading-snug text-ink transition-colors group-hover:text-accent">
                {article.title}
              </p>
            </LocaleLink>
          </li>
        ))}
      </ul>
    </aside>
  );
}
