import { Suspense, lazy, type ComponentType, type ReactElement, type ReactNode } from 'react';
import {
  Outlet,
  Route,
  RouterProvider,
  ScrollRestoration,
  createBrowserRouter,
  createRoutesFromElements,
} from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import { LanguageProvider } from './lib/i18n';
import { PREFIXED_LOCALES } from './lib/locale';
import { RootRouteError, RouteError } from './components/RouteError';
import { SiteLayout } from './components/SiteLayout';
import { ArticleLoading, RailLayout } from './components/PageWithRail';
import { ListSkeleton, TextSkeleton } from './components/Skeletons';
import { Home } from './pages/Home';
import { NotFound } from './pages/NotFound';

// Home and NotFound stay eager: Home is the LCP route (no lazy waterfall on the
// landing page) and NotFound is tiny and doubles as a fallback target. Every
// other route is code-split so readers never download admin/static/secondary
// JS up front. Vite emits one chunk per dynamic import below.
// For a direct visit to an already rendered page, leave the worker HTML in
// place while its chunk loads. React.lazy alone would replace it with a
// skeleton on first mount. Other routes retain normal Suspense behaviour.
const readerImports = {
  article: () => import('./pages/ArticlePage').then((m) => ({ default: m.ArticlePage })),
  category: () => import('./pages/Category').then((m) => ({ default: m.Category })),
  tag: () => import('./pages/TagPage').then((m) => ({ default: m.TagPage })),
};
type ReaderKind = keyof typeof readerImports;
const readerPages: Record<ReaderKind, ComponentType> = {
  article: lazy(readerImports.article),
  category: lazy(readerImports.category),
  tag: lazy(readerImports.tag),
};

function ReaderPage({ kind }: { kind: ReaderKind }) {
  const Component = readerPages[kind];
  return <Component />;
}

export async function prepareReaderPage(kind: ReaderKind) {
  readerPages[kind] = (await readerImports[kind]()).default;
}

const AuthorPage = lazy(() =>
  import('./pages/AuthorPage').then((m) => ({ default: m.AuthorPage })),
);
const Instagram = lazy(() => import('./pages/Instagram').then((m) => ({ default: m.Instagram })));
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const Search = lazy(() => import('./pages/Search').then((m) => ({ default: m.Search })));
const AdminApp = lazy(() => import('./admin/AdminApp').then((m) => ({ default: m.AdminApp })));

const AboutUs = lazy(() => import('./pages/static/AboutUs').then((m) => ({ default: m.AboutUs })));
const Careers = lazy(() => import('./pages/static/Careers').then((m) => ({ default: m.Careers })));
const Advertise = lazy(() =>
  import('./pages/static/Advertise').then((m) => ({ default: m.Advertise })),
);
const AdvertiseStart = lazy(() =>
  import('./pages/advertise/AdvertiseStart').then((m) => ({ default: m.AdvertiseStart })),
);
const AdvertiserDashboard = lazy(() =>
  import('./pages/advertise/Dashboard').then((m) => ({ default: m.Dashboard })),
);
const AdvertiseSuccess = lazy(() =>
  import('./pages/advertise/Success').then((m) => ({ default: m.Success })),
);
const AdvertisingTerms = lazy(() =>
  import('./pages/advertise/AdvertisingTerms').then((m) => ({ default: m.AdvertisingTerms })),
);
const Corrections = lazy(() =>
  import('./pages/static/Corrections').then((m) => ({ default: m.Corrections })),
);
const ReportContent = lazy(() =>
  import('./pages/static/ReportContent').then((m) => ({ default: m.ReportContent })),
);
const PrivacyNotice = lazy(() =>
  import('./pages/static/PrivacyNotice').then((m) => ({ default: m.PrivacyNotice })),
);
const CookieNotice = lazy(() =>
  import('./pages/static/CookieNotice').then((m) => ({ default: m.CookieNotice })),
);
const TermsOfUse = lazy(() =>
  import('./pages/static/TermsOfUse').then((m) => ({ default: m.TermsOfUse })),
);
const Accessibility = lazy(() =>
  import('./pages/static/Accessibility').then((m) => ({ default: m.Accessibility })),
);
const CustomerCenter = lazy(() =>
  import('./pages/static/CustomerCenter').then((m) => ({ default: m.CustomerCenter })),
);
const ContactUs = lazy(() =>
  import('./pages/static/ContactUs').then((m) => ({ default: m.ContactUs })),
);
const Subscribe = lazy(() =>
  import('./pages/static/Subscribe').then((m) => ({ default: m.Subscribe })),
);
const Newsletters = lazy(() =>
  import('./pages/static/Newsletters').then((m) => ({ default: m.Newsletters })),
);
const NewsletterConfirm = lazy(() =>
  import('./pages/NewsletterAction').then((m) => ({ default: m.NewsletterConfirm })),
);
const NewsletterUnsubscribe = lazy(() =>
  import('./pages/NewsletterAction').then((m) => ({ default: m.NewsletterUnsubscribe })),
);
const RssFeeds = lazy(() =>
  import('./pages/static/RssFeeds').then((m) => ({ default: m.RssFeeds })),
);
const Podcasts = lazy(() =>
  import('./pages/static/Podcasts').then((m) => ({ default: m.Podcasts })),
);
const Video = lazy(() => import('./pages/static/Video').then((m) => ({ default: m.Video })));

// Footer/static pages. Single-segment static paths out-rank the dynamic
// `:category` route in React Router, so these resolve correctly.
const STATIC_PAGES: { path: string; element: ReactElement; rail?: false }[] = [
  { path: 'library', element: <Library />, rail: false },
  { path: 'instagram', element: <Instagram />, rail: false },
  { path: 'about', element: <AboutUs /> },
  { path: 'careers', element: <Careers /> },
  { path: 'advertise', element: <Advertise /> },
  { path: 'advertise/start', element: <AdvertiseStart />, rail: false },
  { path: 'advertise/dashboard', element: <AdvertiserDashboard />, rail: false },
  { path: 'advertise/success', element: <AdvertiseSuccess />, rail: false },
  { path: 'advertising-terms', element: <AdvertisingTerms /> },
  { path: 'corrections', element: <Corrections /> },
  { path: 'report-content', element: <ReportContent /> },
  { path: 'privacy', element: <PrivacyNotice /> },
  { path: 'cookie-notice', element: <CookieNotice /> },
  { path: 'terms', element: <TermsOfUse /> },
  { path: 'accessibility', element: <Accessibility /> },
  { path: 'customer-center', element: <CustomerCenter /> },
  { path: 'contact', element: <ContactUs /> },
  { path: 'subscribe', element: <Subscribe /> },
  { path: 'newsletters', element: <Newsletters /> },
  { path: 'newsletter/confirm', element: <NewsletterConfirm />, rail: false },
  { path: 'newsletter/unsubscribe', element: <NewsletterUnsubscribe />, rail: false },
  { path: 'rss', element: <RssFeeds /> },
  { path: 'podcasts', element: <Podcasts /> },
  { path: 'video', element: <Video /> },
];

/**
 * The public reader routes, rendered identically for every edition. They are
 * declared once here and mounted once per edition in {@link App}: at the site
 * root (the English edition, no path prefix) and under each prefixed-locale path
 * (`/es`, `/fr`). Returning the `<Route>` children keeps a single source of
 * truth so adding a page or an edition never duplicates route definitions.
 */
function publicRoutes(): ReactNode {
  return (
    <Route element={<SiteLayout />}>
      {/* A page that fails renders its error inside the layout: the masthead,
          navigation and footer stay usable. */}
      <Route errorElement={<RouteError />}>
        <Route index element={<Home />} />
        <Route
          path="article/:slug"
          element={
            <Suspense fallback={<ArticleLoading />}>
              <ReaderPage kind="article" />
            </Suspense>
          }
        />
        {/* Pages with their own full-width flow: no rail. */}
        {STATIC_PAGES.filter((p) => p.rail === false).map((p) => (
          <Route
            key={p.path}
            path={p.path}
            element={<Suspense fallback={<TextSkeleton />}>{p.element}</Suspense>}
          />
        ))}
        {/* Everything else reads beside the shared rail, which belongs to the layout
            so it stays put while a page loads. */}
        <Route element={<RailLayout />}>
          <Route
            path="author/:slug"
            element={
              <Suspense fallback={<ListSkeleton />}>
                <AuthorPage />
              </Suspense>
            }
          />
          <Route
            path="tag/:tag"
            element={
              <Suspense fallback={<ListSkeleton />}>
                <ReaderPage kind="tag" />
              </Suspense>
            }
          />
          <Route
            path="search"
            element={
              <Suspense fallback={<ListSkeleton />}>
                <Search />
              </Suspense>
            }
          />
          {STATIC_PAGES.filter((p) => p.rail !== false).map((p) => (
            <Route
              key={p.path}
              path={p.path}
              element={<Suspense fallback={<TextSkeleton />}>{p.element}</Suspense>}
            />
          ))}
          <Route
            path=":category"
            element={
              <Suspense fallback={<ListSkeleton grid />}>
                <ReaderPage kind="category" />
              </Suspense>
            }
          />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Route>
  );
}

/** Provides the active edition to the public route tree below it. */
function Edition({ lang }: { lang?: Parameters<typeof LanguageProvider>[0]['lang'] }) {
  return (
    <LanguageProvider lang={lang}>
      <Outlet />
    </LanguageProvider>
  );
}

/**
 * Restore each history entry independently. A new visit from the masthead
 * must start at the top even if an older entry has the same pathname.
 * In-place searches and filters opt out of the reset at the call site.
 */
function Root() {
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  );
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<Root />} errorElement={<RootRouteError />}>
      <Route
        path="/admin/*"
        element={
          <Suspense fallback={null}>
            <AdminApp />
          </Suspense>
        }
      />
      {/* Prefixed editions (`/es`, `/fr`) — literal paths, declared before
          the English root so they match ahead of the `:category` route.
          An unknown locale-shaped segment (e.g. `/de`) falls through to the
          English tree and 404s via the category resolver. */}
      {PREFIXED_LOCALES.map((locale) => (
        <Route key={locale} path={`/${locale}`} element={<Edition lang={locale} />}>
          {publicRoutes()}
        </Route>
      ))}
      {/* English edition at the site root (no prefix, canonical). */}
      <Route path="/" element={<Edition />}>
        {publicRoutes()}
      </Route>
    </Route>,
  ),
);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
