import { useId, useState, type ReactNode } from 'react';
import {
  CATEGORIES,
  categorySlug,
  GOOGLE_PREFERRED_SOURCE_URL,
  type Language,
  MENTION_PROFILE_URL,
  metaProfilesFor,
  telegramChannelFor,
} from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { LocaleLink } from '../lib/locale';
import { categoryLabel } from '../lib/dictionary';
import { GoogleIcon, InstagramIcon, MentionIcon, TelegramIcon, ThreadsIcon } from './SocialIcons';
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
  const profiles = metaProfilesFor(lang);
  return [
    { href: telegramChannelFor(lang).url, labelKey: 'onTelegram', Icon: TelegramIcon },
    { href: profiles.instagram, labelKey: 'onInstagram', Icon: InstagramIcon },
    { href: profiles.threads, labelKey: 'onThreads', Icon: ThreadsIcon },
    { href: MENTION_PROFILE_URL, labelKey: 'onMention', Icon: MentionIcon },
    { href: GOOGLE_PREFERRED_SOURCE_URL, labelKey: 'preferredSource', Icon: GoogleIcon },
  ] as const;
}

const FOOTER_LINK_CLASS =
  'flex min-h-11 items-center font-body text-[0.85rem] text-ink-soft transition-colors hover:text-accent sm:inline';

/** One list per group. Only small screens need a disclosure control. */
function FooterGroup({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <h3 className="label text-[0.6875rem] font-bold text-ink sm:mb-2">
        <span className="hidden sm:block">{title}</span>
        <button
          type="button"
          className="flex min-h-11 w-full items-center justify-between text-left sm:hidden"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
        >
          {title}
          <span aria-hidden="true" className="text-lg font-normal leading-none">
            {open ? '−' : '+'}
          </span>
        </button>
      </h3>
      <ul
        id={id}
        className={`${open ? 'flex' : 'hidden'} flex-col text-sm leading-5 sm:flex sm:gap-1.5`}
      >
        {children}
      </ul>
    </div>
  );
}

/** WSJ-style multi-column footer: link groups + wordmark + copyright. */
export function Footer({ showSignup = true }: { showSignup?: boolean }) {
  const { lang, t } = useLang();

  return (
    <footer className="mx-auto w-full max-w-6xl bg-paper px-4 wrap-anywhere">
      <div className="border-t-3 border-ink pb-6 sm:pt-6">
        {showSignup ? (
          <NewsletterSignup className="border-b border-rule py-5 sm:mb-5 sm:pt-0" />
        ) : null}
        <div className="divide-y divide-rule sm:grid sm:grid-cols-3 sm:gap-x-4 sm:gap-y-6 sm:divide-y-0 lg:grid-cols-5 lg:gap-x-8">
          <FooterGroup title={t('sectionsTitle')}>
            {CATEGORIES.map((category) => (
              <li key={category}>
                <LocaleLink to={`/${categorySlug(category)}`} className={FOOTER_LINK_CLASS}>
                  {categoryLabel(category, lang)}
                </LocaleLink>
              </li>
            ))}
          </FooterGroup>

          {COLUMNS.map((column) => (
            <FooterGroup key={column.titleKey} title={t(column.titleKey)}>
              {column.links.map((link) => (
                <li key={link.labelKey}>
                  <LocaleLink to={link.to} className={FOOTER_LINK_CLASS}>
                    {t(link.labelKey)}
                  </LocaleLink>
                </li>
              ))}
            </FooterGroup>
          ))}
        </div>

        <div className="flex flex-col gap-3 border-t border-rule pt-5 sm:mt-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3">
            <LocaleLink to="/" className="block w-full max-w-sm sm:w-80">
              <Wordmark />
            </LocaleLink>
            <ul className="-ml-3 flex max-w-full shrink-0 flex-wrap items-center sm:ml-0">
              {socialLinks(lang).map(({ href, labelKey, Icon }) => (
                <li key={href}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t(labelKey)}
                    title={t(labelKey)}
                    className="flex size-11 items-center justify-center text-ink-soft transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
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
