import {
  CATEGORIES,
  categorySlug,
  GOOGLE_PREFERRED_SOURCE_URL,
  type Language,
  MENTION_PROFILE_URL,
  telegramChannelFor,
} from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { categoryLabel } from '../lib/dictionary';
import { GoogleIcon, MentionIcon, TelegramIcon } from './SocialIcons';
import { Wordmark } from './Wordmark';
import { NewsletterSignup } from './NewsletterSignup';

/** A footer link whose visible label comes from a dictionary key. */
interface FooterLink {
  labelKey: string;
  to: string;
}

/** A footer column whose title comes from a dictionary key. */
interface FooterColumn {
  titleKey: string;
  links: FooterLink[];
}

// Routes stay identical across editions; only the visible labels are localized.
// The "Sections" column is rendered specially from CATEGORIES (localized via
// categoryLabel) so adding an edition needs no per-language link list here.
const COLUMNS: FooterColumn[] = [
  {
    titleKey: 'customerService',
    links: [
      { labelKey: 'customerCenter', to: '/customer-center' },
      { labelKey: 'contactUs', to: '/contact' },
      { labelKey: 'subscribe', to: '/subscribe' },
      { labelKey: 'newsletters', to: '/newsletters' },
    ],
  },
  {
    titleKey: 'tools',
    links: [
      { labelKey: 'search', to: '/search' },
      { labelKey: 'rssFeeds', to: '/rss' },
      { labelKey: 'podcasts', to: '/podcasts' },
      { labelKey: 'video', to: '/video' },
    ],
  },
  {
    titleKey: 'company',
    links: [
      { labelKey: 'aboutUs', to: '/about' },
      { labelKey: 'careers', to: '/careers' },
      { labelKey: 'advertise', to: '/advertise' },
      { labelKey: 'corrections', to: '/corrections' },
      { labelKey: 'reportContent', to: '/report-content' },
    ],
  },
  {
    titleKey: 'moreTitle',
    links: [
      { labelKey: 'privacy', to: '/privacy' },
      { labelKey: 'cookieNotice', to: '/cookie-notice' },
      { labelKey: 'terms', to: '/terms' },
      { labelKey: 'advertisingTerms', to: '/advertising-terms' },
      { labelKey: 'accessibility', to: '/accessibility' },
    ],
  },
];

/**
 * The paper's profiles, plus its Google preferred-source page, shown as icons;
 * `labelKey` names each for screen readers.
 */
function socialLinks(lang: Language) {
  return [
    { href: telegramChannelFor(lang).url, labelKey: 'onTelegram', Icon: TelegramIcon },
    { href: MENTION_PROFILE_URL, labelKey: 'onMention', Icon: MentionIcon },
    { href: GOOGLE_PREFERRED_SOURCE_URL, labelKey: 'preferredSource', Icon: GoogleIcon },
  ] as const;
}

const FOOTER_LINK_CLASS =
  'font-body text-[0.85rem] text-ink-soft transition-colors hover:text-accent';

/** WSJ-style multi-column footer: link groups + wordmark + copyright. */
export function Footer({ showSignup = true }: { showSignup?: boolean }) {
  const { lang, t } = useLang();

  return (
    <footer className="mx-auto w-full max-w-6xl bg-paper px-4 wrap-anywhere">
      <div className="border-t-3 border-ink py-6">
        {showSignup ? <NewsletterSignup className="mb-5 border-b border-rule pb-5" /> : null}
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-8">
          <div>
            <h3 className="label mb-2 text-[0.6875rem] font-bold text-ink">{t('sectionsTitle')}</h3>
            <ul className="flex flex-col gap-2 text-sm leading-5 sm:gap-1.5">
              {CATEGORIES.map((category) => (
                <li key={category}>
                  <LocaleLink to={`/${categorySlug(category)}`} className={FOOTER_LINK_CLASS}>
                    {categoryLabel(category, lang)}
                  </LocaleLink>
                </li>
              ))}
            </ul>
          </div>

          {COLUMNS.map((column) => (
            <div key={column.titleKey}>
              <h3 className="label mb-2 text-[0.6875rem] font-bold text-ink">
                {t(column.titleKey)}
              </h3>
              <ul className="flex flex-col gap-2 text-sm leading-5 sm:gap-1.5">
                {column.links.map((link) => (
                  <li key={link.labelKey}>
                    <LocaleLink to={link.to} className={FOOTER_LINK_CLASS}>
                      {t(link.labelKey)}
                    </LocaleLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-rule pt-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-5">
            <LocaleLink to="/" className="block w-full max-w-sm sm:w-80">
              <Wordmark />
            </LocaleLink>
            <ul className="flex shrink-0 items-center gap-3">
              {socialLinks(lang).map(({ href, labelKey, Icon }) => (
                <li key={href}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t(labelKey)}
                    title={t(labelKey)}
                    className="block text-ink-soft transition-colors hover:text-accent"
                  >
                    <Icon className="h-5 w-5" />
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <p className="label text-[0.625rem] text-muted">
            {t('copyright', { x: String(new Date().getFullYear()) })}
          </p>
        </div>
      </div>
    </footer>
  );
}
