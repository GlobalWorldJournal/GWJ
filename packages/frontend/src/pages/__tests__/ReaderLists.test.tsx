import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PaginatedPublicArticles, PublicArticle } from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { localeFromPath } from '../../lib/locale';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';

const getArticles =
  vi.fn<
    (query: Record<string, unknown>, signal?: AbortSignal) => Promise<PaginatedPublicArticles>
  >();
const searchArticles = vi.fn<(...args: unknown[]) => Promise<PaginatedPublicArticles>>();

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    getArticles: (query: Record<string, unknown>, signal?: AbortSignal) =>
      getArticles(query, signal),
    searchArticles: (...args: unknown[]) => searchArticles(...args),
  };
});

const { Category } = await import('../Category');
const { AuthorPage } = await import('../AuthorPage');
const { Search } = await import('../Search');
const { TagPage } = await import('../TagPage');

function story(n: number): PublicArticle {
  return {
    id: String(n).padStart(24, '0'),
    slug: `story-${n}`,
    title: `Story ${n}`,
    category: 'World',
    language: 'en',
    author: 'Eleanor Vance',
    body: 'Body.',
    status: 'published',
    featured: 0,
    tags: [],
    seo: {},
    publishedAt: '2026-06-23T00:00:00.000Z',
    createdAt: '2026-06-23T00:00:00.000Z',
    updatedAt: '2026-06-23T00:00:00.000Z',
  };
}

function page(numbers: number[], pageNo: number, totalPages: number): PaginatedPublicArticles {
  return {
    data: numbers.map(story),
    pagination: { page: pageNo, limit: 20, total: 0, totalPages },
  };
}

function renderAt(path: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider lang={localeFromPath(path)}>
          <Routes>
            <Route path="/search" element={<Search />} />
            <Route path="/tag/:tag" element={<TagPage />} />
            <Route path="/author/:slug" element={<AuthorPage />} />
            <Route
              path="/es/author/:slug"
              element={
                <>
                  <LanguageSwitcher />
                  <AuthorPage />
                </>
              }
            />
            <Route path="/:category" element={<Category />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  getArticles.mockReset();
  searchArticles.mockReset();
});

describe('reader lists', () => {
  it('a section shows every page: "Load more" appends the next one, then disappears', async () => {
    getArticles.mockImplementation(async (query) =>
      query.page === 1 ? page([1, 2], 1, 2) : page([3], 2, 2),
    );
    renderAt('/world');
    expect(await screen.findByText('Story 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Story 3')).toBeInTheDocument();
    expect(screen.getByText('Story 1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull());
  });

  it('a writer page asks the API for that writer\\u2019s stories, newest first', async () => {
    getArticles.mockResolvedValue(page([1], 1, 1));
    renderAt('/author/eleanor-vance');
    expect(await screen.findByText('Story 1')).toBeInTheDocument();
    expect(getArticles.mock.calls[0]?.[0]).toMatchObject({
      author: 'Eleanor Vance',
      sort: 'latest',
    });
  });

  it('reports an out-of-edition writer without requesting a replacement profile', () => {
    renderAt('/es/author/eleanor-vance?ref=desk#bio');
    expect(screen.getByText('Autor no encontrado.')).toBeInTheDocument();
    expect(getArticles).not.toHaveBeenCalled();
  });

  it('links to other editions’ front pages for a Spanish-only writer', async () => {
    getArticles.mockResolvedValue(page([], 1, 1));
    const view = renderAt('/es/author/ines-valcarcel?ref=desk#bio');
    expect(await screen.findByRole('heading', { name: 'Inés Valcárcel' })).toBeInTheDocument();
    expect(getArticles).toHaveBeenCalledTimes(1);
    expect(getArticles.mock.calls[0]?.[0]).toMatchObject({
      author: 'Inés Valcárcel',
      language: 'es',
      sort: 'latest',
    });
    expect(screen.getByText(/Inés Valcárcel cubre Mercados para/)).toBeInTheDocument();
    expect(screen.getByText('IV')).toHaveAttribute('aria-hidden', 'true');
    expect(view.container.querySelector('header img')).toBeNull();
    expect(screen.getByRole('link', { name: 'English' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Français' })).toHaveAttribute('href', '/fr');
    for (const selector of ['rel="canonical"', 'hreflang="es"', 'hreflang="x-default"']) {
      expect(document.head.querySelector(`link[${selector}]`)?.getAttribute('href')).toMatch(
        /\/es\/author\/ines-valcarcel$/,
      );
    }
    expect(document.head.querySelector('link[hreflang="en"], link[hreflang="fr"]')).toBeNull();
  });

  it('keeps a shared profile and query when switching editions', async () => {
    getArticles.mockResolvedValue(page([], 1, 1));
    renderAt('/es/author/lucia-ferrer?ref=desk#bio');
    expect(await screen.findByRole('heading', { name: 'Lucía Ferrer' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'English' })).toHaveAttribute(
      'href',
      '/author/lucia-ferrer?ref=desk#bio',
    );
    expect(screen.getByRole('link', { name: 'Français' })).toHaveAttribute(
      'href',
      '/fr/author/lucia-ferrer?ref=desk#bio',
    );
    expect(document.head.querySelector('link[hreflang="fr"]')?.getAttribute('href')).toMatch(
      /\/fr\/author\/lucia-ferrer$/,
    );
  });

  it('an unknown writer is reported, not an empty page', () => {
    renderAt('/author/nobody-here');
    expect(screen.getByText('Author not found.')).toBeInTheDocument();
  });

  it('search shows the URL\\u2019s query in the box and its results', async () => {
    searchArticles.mockResolvedValue(page([7], 1, 1));
    renderAt('/search?q=NATO');
    expect(screen.getByDisplayValue('NATO')).toBeInTheDocument();
    expect(await screen.findByText('Story 7')).toBeInTheDocument();
    expect(searchArticles.mock.calls[0]?.[0]).toBe('NATO');
    expect(screen.getByRole('link', { name: 'By Eleanor Vance' })).toHaveAttribute(
      'href',
      '/author/eleanor-vance',
    );
  });

  it('tag results use small thumbnails and keep their links on the headline', async () => {
    getArticles.mockResolvedValue({
      ...page([1], 1, 1),
      data: [
        {
          ...story(1),
          heroImage: {
            url: 'https://cdn.example.test/port.webp',
            alt: 'Port',
            width: 1200,
            height: 800,
            variants: [{ width: 400, url: 'https://cdn.example.test/port-400.webp' }],
          },
        },
      ],
    });
    renderAt('/tag/Port');
    const link = await screen.findByRole('link', { name: 'Story 1' });
    expect(link).toHaveAttribute('href', '/article/story-1');
    expect(link.closest('li')?.querySelector('img')).toHaveAttribute('sizes', '72px');
  });
});
