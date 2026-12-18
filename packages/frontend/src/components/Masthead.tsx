import type { Ref } from 'react';
import { formatDateline } from '../lib/format';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { useNewsletterAccepting } from '../lib/useNewsletterAccepting';
import { LanguageSwitcher } from './LanguageSwitcher';
import { Wordmark } from './Wordmark';

interface MastheadProps {
  isFrontPage: boolean;
  ref?: Ref<HTMLElement>;
}

/** The masthead scrolls away. Only SectionNav owns the section links. */
export function Masthead({ isFrontPage, ref }: MastheadProps) {
  const { lang, t } = useLang();
  const newsletterOpen = useNewsletterAccepting();
  const Heading = isFrontPage ? 'h1' : 'p';
  const date = new Date();

  return (
    <header ref={ref} className="mx-auto w-full max-w-6xl bg-paper px-4 pt-2 sm:pt-3">
      <div className="flex items-center justify-between gap-3 font-label text-xs text-ink sm:text-[0.8125rem]">
        <time dateTime={date.toISOString()}>{formatDateline(date, lang)}</time>
        <div className="flex shrink-0 items-center gap-5">
          {newsletterOpen ? (
            <LocaleLink
              to="/newsletters"
              className="hidden font-semibold text-accent underline-offset-4 hover:underline lg:inline"
            >
              {t('newsletterNavLink')}
            </LocaleLink>
          ) : null}
          <LanguageSwitcher />
        </div>
      </div>
      <Heading className="border-b border-ink pt-2 pb-4 sm:pt-4 sm:pb-6">
        <LocaleLink to="/" className="mx-auto block w-full sm:w-[88%]">
          <Wordmark priority />
        </LocaleLink>
      </Heading>
    </header>
  );
}
