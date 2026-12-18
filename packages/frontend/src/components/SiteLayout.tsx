import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useLang } from '../lib/i18n';
import { staticMeta } from '../lib/pageMeta';
import { usePageMeta } from '../lib/usePageMeta';
import { stripLocale } from '../lib/locale';
import { Masthead } from './Masthead';
import { SectionNav } from './SectionNav';
import { Footer } from './Footer';

/** Public reader shell: masthead + section nav + routed page + footer. */
export function SiteLayout() {
  const { lang, t } = useLang();
  const { pathname } = useLocation();
  const path = stripLocale(pathname);
  const isFrontPage = path === '/';
  // Keep only one signup per page and leave confirmation/opt-out flows clear.
  const showFooterSignup =
    !isFrontPage &&
    !path.startsWith('/article/') &&
    path.replace(/\/$/, '') !== '/newsletters' &&
    !path.startsWith('/newsletter/');
  const masthead = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);

  // Follow the real masthead height across locales, zoom and restored scroll positions.
  useEffect(() => {
    const header = masthead.current;
    if (!header || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) setCompact(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  // Footer pages (About, Terms, Advertise…) are static copy: one place names them all.
  usePageMeta(staticMeta(path.replace(/\/$/, ''), lang));

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="label sr-only z-50 bg-ink px-4 py-2 text-[0.75rem] text-paper focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {t('skipToContent')}
      </a>
      {/* The wordmark is the page's <h1> only on a front page; elsewhere the
          story or section title is, and the wordmark is a link. */}
      <Masthead ref={masthead} isFrontPage={isFrontPage} />
      <SectionNav compact={compact} />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 scroll-mt-14 px-4 pt-5 pb-7 outline-none"
      >
        <Outlet />
      </main>
      <Footer showSignup={showFooterSignup} />
    </div>
  );
}
