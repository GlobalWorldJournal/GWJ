import { useQuery } from '@tanstack/react-query';
import { getCorrections } from '../../lib/api';
import { LocaleLink } from '../../lib/locale';
import { formatDateTime } from '../../lib/format';
import { useLang } from '../../lib/i18n';
import { CORRECTIONS_COPY, CORRECTIONS_EMAIL } from './Corrections.copy';

export function Corrections() {
  const { lang, t } = useLang();
  const { data, isError } = useQuery({
    queryKey: ['corrections', lang],
    queryFn: ({ signal }) => getCorrections(lang, signal),
  });
  const latest = {
    en: 'Latest corrections',
    es: 'Últimas correcciones',
    fr: 'Derniers rectificatifs',
  };
  const copy = CORRECTIONS_COPY[lang];
  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-8 border-b-3 border-ink pb-4">
        <h1 className="headline text-4xl text-ink">{copy.title}</h1>
        <p className="label mt-2 text-[0.6875rem] tracking-[0.12em] text-muted">
          The Global World Journal
        </p>
      </header>
      <div className="prose-static flex flex-col gap-4 font-body text-[1.05rem] leading-relaxed text-ink">
        <p>{copy.intro}</p>
        {isError ? <p role="status">{t('loadingError')}</p> : null}
        {data?.data.length ? (
          <section aria-labelledby="recent-corrections">
            <h2 id="recent-corrections" className="headline mt-4 text-2xl text-ink">
              {latest[lang]}
            </h2>
            <ol className="divide-y divide-rule">
              {data.data.map((note) => (
                <li key={note.slug + note.at + note.text} className="py-4">
                  <time dateTime={note.at} className="label block text-xs text-muted">
                    {formatDateTime(note.at, lang)}
                  </time>
                  <LocaleLink
                    to={`/article/${note.slug}#corrections-heading`}
                    className="headline mt-1 block text-xl hover:text-accent"
                  >
                    {note.title}
                  </LocaleLink>
                  <p className="mt-2">{note.text}</p>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
        <h2 className="headline text-2xl text-ink mt-4">{copy.policy.heading}</h2>
        <p>{copy.policy.body}</p>
        <h2 className="headline text-2xl text-ink mt-4">{copy.report.heading}</h2>
        <p>
          {copy.report.before}{' '}
          <a className="text-accent hover:underline" href={`mailto:${CORRECTIONS_EMAIL}`}>
            {CORRECTIONS_EMAIL}
          </a>{' '}
          {copy.report.after}
        </p>
      </div>
    </div>
  );
}
