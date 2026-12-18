import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../lib/i18n';
import { localeFromPath } from '../../lib/locale';
import worker from '../../worker';
import { Instagram } from '../Instagram';

function view(path: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider lang={localeFromPath(path)}>
          <Instagram />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Instagram profile links', () => {
  it('shows one accessible localized link per article with its responsive photo', async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          {
            title: 'El puerto',
            slug: 'el-puerto',
            category: 'World',
            heroImage: {
              url: 'https://cdn.example.test/articles/hero.webp',
              alt: 'Un barco',
              width: 1200,
              variants: [{ width: 400, url: 'https://cdn.example.test/articles/small.webp' }],
            },
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetch);
    view('/es/instagram');
    const link = await screen.findByRole('link', { name: 'El puerto' });
    expect(link).toHaveAttribute('href', '/es/article/el-puerto');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Leer la noticia')).toBeInTheDocument();
    expect(screen.getByAltText('Un barco')).toHaveAttribute(
      'sizes',
      expect.stringContaining('100vw'),
    );
    expect(screen.getByAltText('Un barco').getAttribute('srcset')).toContain('small.webp 400w');
    expect(fetch.mock.calls[0]?.[0]).toContain('/api/instagram?language=es');
  });

  it('leads with the latest link on narrow screens and keeps the remaining pairs in order', async () => {
    const data = ['first', 'second', 'third'].map((slug) => ({
      slug,
      title: slug,
      category: 'Markets',
      heroImage: { url: 'https://cdn.example.test/articles/hero.webp', alt: slug },
    }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data })));
    view('/instagram');
    const links = await screen.findAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      data.map((item) => `/article/${item.slug}`),
    );
    expect(links[0]?.closest('li')).toHaveClass('col-span-2', 'sm:col-span-1');
    expect(links[1]?.closest('li')).not.toHaveClass('col-span-2');
  });

  it('sends readers of an empty edition to its own front page without substituting posts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data: [] })));
    view('/fr/instagram');
    expect(await screen.findByRole('link', { name: 'Lire l’édition française' })).toHaveAttribute(
      'href',
      '/fr',
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Vu sur Instagram');
  });

  it('serves a noindex reader page in every edition', async () => {
    for (const path of ['/instagram', '/es/instagram', '/fr/instagram']) {
      const response = await worker.fetch(new Request(`https://reader.example.test${path}`), {
        SITE_URL: 'https://reader.example.test',
        API_BASE_URL: 'https://api.example.test',
        ASSETS: {
          fetch: async () =>
            new Response('<html><head><title>GWJ</title></head><body></body></html>'),
        },
      });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).toContain(`href="https://reader.example.test${path}"`);
    }
  });
});
