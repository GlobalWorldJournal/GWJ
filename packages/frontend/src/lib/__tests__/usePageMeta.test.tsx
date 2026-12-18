import { StrictMode, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PublicArticle } from '@gwj/shared-types';
import worker from '../../worker';
import { LanguageProvider } from '../i18n';
import { localeFromPath } from '../locale';
import {
  articleMeta,
  homeMeta,
  notFoundMeta,
  searchMeta,
  staticMeta,
  tagMeta,
  type PageMeta,
} from '../pageMeta';
import { usePageMeta } from '../usePageMeta';

const SITE = 'https://reader.example.test';
const article: PublicArticle = {
  id: 'a'.repeat(24),
  slug: 'el-puerto',
  title: 'El puerto',
  category: 'World',
  language: 'es',
  author: 'Ana',
  body: 'Una noticia.',
  status: 'published',
  featured: 0,
  tags: ['Tráfico', 'Economía'],
  seo: { metaTitle: 'El puerto & su gente', metaDescription: 'Desde el muelle' },
  heroImage: {
    url: 'https://cdn.example.test/port.webp',
    width: 1600,
    height: 800,
    alt: 'Un barco',
  },
  publishedAt: '2026-06-23T00:00:00.000Z',
  createdAt: '2026-06-23T00:00:00.000Z',
  updatedAt: '2026-06-23T00:00:00.000Z',
  translations: [
    { id: 'b'.repeat(24), language: 'en', slug: 'port', status: 'published' },
    { id: 'c'.repeat(24), language: 'fr', slug: 'le-port', status: 'draft' },
  ],
};

function Layout({ children }: { children: ReactNode }) {
  usePageMeta(null);
  return children;
}

function Page({ meta, story }: { meta: PageMeta | null; story?: PublicArticle }) {
  usePageMeta(meta, story);
  return null;
}

function page(path: string, meta: PageMeta | null, story?: PublicArticle) {
  return (
    <StrictMode>
      <MemoryRouter key={path} initialEntries={[path]}>
        <LanguageProvider lang={localeFromPath(path)}>
          <Layout>
            <Page meta={meta} story={story} />
          </Layout>
        </LanguageProvider>
      </MemoryRouter>
    </StrictMode>
  );
}

function content(key: string) {
  return document.head
    .querySelector(`meta[property="${key}"],meta[name="${key}"]`)
    ?.getAttribute('content');
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.replaceChildren();
});

describe('page metadata when React takes over', () => {
  it('switches the organization profiles when a reader enters and leaves the Spanish edition', () => {
    const view = render(page('/', homeMeta('en')));
    view.rerender(page('/es', homeMeta('es')));
    expect(document.head.textContent).toContain('https://www.instagram.com/gwj_es/');
    expect(document.head.textContent).toContain('https://www.threads.com/@gwj_es');
    expect(document.head.textContent).not.toContain(
      'https://www.instagram.com/globalworldjournal/',
    );
    expect(document.head.textContent).not.toContain('https://www.threads.com/@globalworldjournal');
    view.rerender(page('/fr', homeMeta('fr')));
    expect(document.head.textContent).not.toContain('https://www.instagram.com/gwj_es/');
    expect(document.head.textContent).not.toContain('https://www.threads.com/@gwj_es');
    expect(document.head.textContent).toContain('https://www.instagram.com/globalworldjournal/');
    expect(document.head.textContent).toContain('https://www.threads.com/@globalworldjournal');
  });

  it('keeps the worker nodes on first paint and switches between cards without mixing two articles', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(article)));
    const shell =
      '<html lang="en"><head><title>GWJ</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body><div id="root"></div></body></html>';
    const response = await worker.fetch(new Request(`${SITE}/es/article/el-puerto`), {
      SITE_URL: SITE,
      API_BASE_URL: 'https://api.example.test',
      ASSETS: { fetch: async () => new Response(shell) },
    });
    expect(response.status).toBe(200);
    const html = new DOMParser().parseFromString(await response.text(), 'text/html');
    document.head.replaceChildren(...html.head.children);
    const initial = Array.from(document.head.children);

    const view = render(page('/es/article/el-puerto', articleMeta(article), article));
    expect(content('og:title')).toBe('El puerto & su gente');
    expect(content('twitter:image:alt')).toBe('Un barco');
    expect(document.head.children).toHaveLength(initial.length);
    for (const [i, node] of initial.entries()) expect(document.head.children[i]).toBe(node);

    const next: PublicArticle = {
      ...article,
      slug: 'otra',
      tags: ['Mundo'],
      translations: [],
      seo: {
        ogImage: 'https://cdn.example.test/card.png',
        metaTitle: 'Otra',
        metaDescription: 'Otra descripción',
      },
    };
    view.rerender(page('/es/article/otra?ref=abc#text', articleMeta(next), next));
    expect(document.title).toBe('Otra');
    expect(content('description')).toBe('Otra descripción');
    expect(content('og:description')).toBe('Otra descripción');
    expect(content('twitter:title')).toBe('Otra');
    expect(content('og:image')).toBe(next.seo.ogImage);
    expect(content('twitter:image')).toBe(next.seo.ogImage);
    expect(content('og:image:width')).toBeUndefined();
    expect(content('og:image:alt')).toBeUndefined();
    expect(content('twitter:image:alt')).toBeUndefined();
    expect(content('og:url')).toBe(`${SITE}/es/article/otra`);
    expect(document.head.querySelectorAll('meta[property="article:tag"]')).toHaveLength(1);
    expect(content('article:tag')).toBe('Mundo');
    expect(document.head.querySelector('link[hreflang="en"]')).toBeNull();
    expect(document.head.querySelector('link[hreflang="x-default"]')).toHaveAttribute(
      'href',
      `${SITE}/es/article/otra`,
    );
    expect(document.head.querySelector('link[as="image"]')).toBeNull();
    expect(document.head.textContent).not.toContain('el-puerto');

    view.rerender(page('/fr/', homeMeta('fr')));
    expect(content('og:type')).toBe('website');
    expect(content('og:locale')).toBe('fr_FR');
    expect(content('og:image')).toBe(`${SITE}/brand/share.png`);
    expect(content('og:image:width')).toBe('1200');
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${SITE}/fr`,
    );
    expect(document.head.querySelector('link[type="application/rss+xml"]')).toHaveAttribute(
      'href',
      '/fr/feed.xml',
    );
    expect(document.head.querySelector('meta[property^="article:"]')).toBeNull();
    expect(document.head.querySelector('script[data-gwj-jsonld]')).not.toHaveTextContent(
      'NewsArticle',
    );
    expect(document.head.textContent).toContain('NewsMediaOrganization');
    const organization = Array.from(document.head.querySelectorAll('script[data-gwj-jsonld]'))
      .map((element) => JSON.parse(element.textContent ?? '{}'))
      .find((entry) => entry['@type'] === 'NewsMediaOrganization');
    expect(organization.sameAs).toEqual(
      expect.arrayContaining([
        'https://www.instagram.com/globalworldjournal/',
        'https://www.threads.com/@globalworldjournal',
      ]),
    );
  });

  it('removes stale previews while loading and never advertises a missing page or token link', () => {
    const view = render(page('/es/article/el-puerto', articleMeta(article), article));
    view.rerender(page('/article/missing', null));
    expect(content('og:image')).toBeUndefined();
    expect(content('article:author')).toBeUndefined();
    expect(document.head.querySelector('script[data-gwj-jsonld]')).not.toHaveTextContent(
      'NewsArticle',
    );
    view.rerender(page('/article/missing', notFoundMeta('en')));
    expect(content('robots')).toBe('noindex');
    expect(content('twitter:card')).toBe('summary');
    view.rerender(
      page('/es/newsletter/confirm?token=one-time-code', staticMeta('/newsletter/confirm', 'es')),
    );
    expect(document.head.innerHTML).not.toContain('one-time-code');
    expect(content('robots')).toBe('noindex');
    expect(content('og:image')).toBeUndefined();
    view.rerender(page('/SEARCH/?q=port', searchMeta('en')));
    expect(content('robots')).toBe('noindex, follow');
    expect(content('og:url')).toMatch(/\/search$/);
    view.rerender(page('/es/tag/UE%2fOTAN', tagMeta('UE/OTAN', 'es')));
    expect(content('og:url')).toMatch(/\/es\/tag\/UE%2FOTAN$/);
    expect(document.head.querySelector('link[hreflang="en"]')).toBeNull();
    expect(document.head.querySelector('link[hreflang="fr"]')).toBeNull();
    expect(document.head.querySelector('link[hreflang="es"]')).toHaveAttribute(
      'href',
      content('og:url'),
    );
    view.rerender(page('/', homeMeta('en')));
    expect(content('robots')).toBe('max-image-preview:large');
  });
});
