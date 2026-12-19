import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CATEGORIES, categorySlug, type Category } from '@gwj/shared-types';
import { useLang } from '../lib/i18n';
import { LocaleLink, LocaleNavLink } from '../lib/locale';
import { categoryLabel, subtopics } from '../lib/dictionary';
import { BookmarkIcon } from './BookmarkIcon';
import { SearchIcon } from './SearchIcon';
import { useNewsletterAccepting } from '../lib/useNewsletterAccepting';

const LINK =
  'flex min-h-11 items-center font-label text-sm font-bold transition-colors hover:text-accent';
const PANEL =
  'absolute inset-x-0 top-full max-h-[calc(100dvh-3.125rem)] overflow-y-auto border-b border-ink bg-paper shadow-lg';

function activeClass(isActive: boolean): string {
  return isActive ? 'text-accent' : 'text-ink';
}

/** Reset disclosures on every navigation, including back/forward and query-only changes. */
export function SectionNav({ compact = false }: { compact?: boolean }) {
  const location = useLocation();
  return <SectionMenu key={location.key} compact={compact} />;
}

function SectionMenu({ compact }: { compact: boolean }) {
  const { lang, t } = useLang();
  const newsletterOpen = useNewsletterAccepting();
  const [expanded, setExpanded] = useState<Category | 'drawer' | null>(null);
  const drawerOpen = expanded === 'drawer';
  function dismissDesktopMenu() {
    if (!drawerOpen) setExpanded(null);
  }
  const navRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const topicRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !navRef.current?.contains(event.target))
        setExpanded(null);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      // Hover can open a panel without keyboard focus. Never steal focus from the page.
      if (navRef.current?.contains(document.activeElement)) {
        (drawerOpen ? toggleRef : topicRef).current?.focus();
      }
      setExpanded(null);
    }
    // A mobile drawer and a desktop topics panel share a list, but not their controls.
    const desktop = window.matchMedia?.('(min-width: 64rem)');
    const reset = () => setExpanded(null);
    desktop?.addEventListener('change', reset);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      desktop?.removeEventListener('change', reset);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [expanded, drawerOpen]);

  return (
    <nav
      ref={navRef}
      aria-label={t('sections')}
      className="sticky top-0 z-20 bg-paper"
      onMouseLeave={(event) => {
        if (!drawerOpen && !event.currentTarget.contains(document.activeElement)) setExpanded(null);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(null);
      }}
    >
      <div className="mx-auto max-w-6xl px-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center">
          <button
            ref={toggleRef}
            type="button"
            className="col-start-1 row-start-1 min-h-11 justify-self-start font-label text-sm font-bold text-ink lg:hidden"
            aria-expanded={drawerOpen}
            aria-controls="section-drawer"
            onClick={() => setExpanded(drawerOpen ? null : 'drawer')}
          >
            {drawerOpen ? t('close') : t('sections')}
          </button>

          {compact ? (
            <LocaleLink
              to="/"
              aria-label={t('homeLink')}
              onMouseEnter={dismissDesktopMenu}
              className="col-start-2 row-start-1 flex min-h-11 items-center justify-self-center lg:col-start-1 lg:justify-self-start"
            >
              <img src="/brand/gwj.svg" width={491} height={310} alt="" className="h-7 w-auto" />
            </LocaleLink>
          ) : null}

          <ul
            id="section-drawer"
            className={`${drawerOpen ? 'flex' : 'hidden'} ${PANEL} flex-col px-4 lg:static lg:col-start-2 lg:row-start-1 lg:flex lg:max-h-none lg:flex-row lg:gap-9 lg:overflow-visible lg:border-0 lg:px-0 lg:shadow-none xl:gap-12`}
          >
            {CATEGORIES.map((category) => {
              const label = categoryLabel(category, lang);
              const showTopics = expanded === category;
              const path = `/${categorySlug(category)}`;
              return (
                <li
                  key={category}
                  className="border-b border-rule-soft last:border-b-0 lg:flex lg:items-center lg:border-0"
                  onMouseEnter={() => {
                    if (!drawerOpen && !window.matchMedia?.('(hover: none)').matches) {
                      setExpanded(category);
                    }
                  }}
                  onBlur={(event) => {
                    if (showTopics && !event.currentTarget.contains(event.relatedTarget))
                      setExpanded(null);
                  }}
                >
                  <LocaleNavLink
                    to={path}
                    className={({ isActive }) => `${LINK} ${activeClass(isActive || showTopics)}`}
                  >
                    {label}
                  </LocaleNavLink>
                  <button
                    ref={showTopics ? topicRef : null}
                    type="button"
                    aria-label={`${t('topics')} · ${label}`}
                    aria-expanded={showTopics}
                    className="-mr-6 hidden h-10 w-6 items-center justify-center text-ink opacity-0 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100 lg:flex"
                    onClick={() => setExpanded(showTopics ? null : category)}
                  >
                    <span aria-hidden="true" className="size-1.5 rotate-45 border-r border-b" />
                  </button>
                  {showTopics ? (
                    <div className={`${PANEL} hidden lg:block`}>
                      <div className="mx-auto max-w-6xl px-4 py-5">
                        <LocaleLink to={path} className="headline text-xl hover:text-accent">
                          {t('allOf', { x: label })}
                        </LocaleLink>
                        <ul className="mt-3 grid grid-cols-4 gap-x-8 gap-y-2 border-t border-rule pt-3">
                          {subtopics(category, lang).map((topic) => (
                            <li key={topic}>
                              <LocaleLink
                                to={`/search?q=${encodeURIComponent(topic)}`}
                                className="text-base hover:text-accent"
                              >
                                {topic}
                              </LocaleLink>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
            {newsletterOpen ? (
              <li className="lg:hidden">
                <LocaleLink to="/newsletters" className={`${LINK} text-accent`}>
                  {t('newsletterNavLink')}
                </LocaleLink>
              </li>
            ) : null}
          </ul>
          <div className="col-start-3 row-start-1 flex justify-self-end">
            <LocaleNavLink
              to="/library"
              aria-label={t('library')}
              title={t('library')}
              onMouseEnter={dismissDesktopMenu}
              className={({ isActive }) =>
                `flex size-11 items-center justify-center transition-colors hover:text-accent ${activeClass(isActive)}`
              }
            >
              {({ isActive }) => <BookmarkIcon filled={isActive} />}
            </LocaleNavLink>
            <LocaleNavLink
              to="/search"
              aria-label={t('search')}
              title={t('search')}
              onMouseEnter={dismissDesktopMenu}
              className={({ isActive }) =>
                `flex size-11 items-center justify-center transition-colors hover:text-accent ${activeClass(isActive)}`
              }
            >
              <SearchIcon className="size-[1.125rem]" />
            </LocaleNavLink>
          </div>
        </div>
        <div className="h-1.5 border-t-2 border-b border-ink" />
      </div>
    </nav>
  );
}
