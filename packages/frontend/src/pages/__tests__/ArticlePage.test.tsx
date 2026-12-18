import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Article, PaginatedArticles } from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';

const getArticle = vi.fn<(slug: string, signal?: AbortSignal) => Promise<Article>>();
const getArticles =
  vi.fn<(query?: Record<string, unknown>, signal?: AbortSignal) => Promise<PaginatedArticles>>();
const getPopularArticles =
  vi.fn<(language: string, limit: number) => Promise<{ data: Article[] }>>();
const reportArticleView = vi.fn<(articleId: string) => void>();

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return {
    ...actual,
    getArticle: (slug: string, signal?: AbortSignal) => getArticle(slug, signal),
    getArticles: (query?: Record<string, unknown>, signal?: AbortSignal) =>
      getArticles(query, signal),
    getPopularArticles: (language: string, limit: number) => getPopularArticles(language, limit),
    reportArticleView: (articleId: string) => reportArticleView(articleId),
  };
});

// Imported AFTER the mock so the page picks up the mocked api module.
const { ArticlePage } = await import('../ArticlePage');

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'main',
    slug: 'lead-story',
    title: 'The Lead Story',
    deck: 'A short deck.',
    kicker: 'World',
    category: 'World',
    language: 'en',
    author: 'Jane Reporter',
    body: 'The body of the article.',
    status: 'published',
    featured: 0,
    tags: [],
    seo: {},
    publishedAt: '2026-06-23T12:00:00.000Z',
    createdAt: '2026-06-23T10:00:00.000Z',
    updatedAt: '2026-06-23T11:00:00.000Z',
    ...overrides,
  };
}

function paginate(data: Article[]): PaginatedArticles {
  return { data, pagination: { page: 1, limit: 50, total: data.length, totalPages: 1 } };
}

function renderPage(lang: 'en' | 'es' = 'en') {
  const prefix = lang === 'es' ? '/es' : '';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${prefix}/article/lead-story`]}>
        <LanguageProvider lang={lang}>
          <Routes>
            <Route path={`${prefix}/article/:slug`} element={<ArticlePage />} />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ArticlePage', () => {
  beforeEach(() => {
    getArticle.mockReset();
    getArticles.mockReset();
    getPopularArticles.mockReset();
    getPopularArticles.mockResolvedValue({ data: [] });
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the article, an edition-aware rail and related sections', async () => {
    const main = makeArticle();
    const others = [
      makeArticle({ id: 'w2', slug: 'world-two', title: 'World Two', author: 'Jane Reporter' }),
      makeArticle({ id: 'w3', slug: 'world-three', title: 'World Three', author: 'Other Writer' }),
    ];
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(paginate([main, ...others]));

    renderPage();

    expect(await screen.findByRole('heading', { name: 'The Lead Story' })).toBeInTheDocument();

    // Most Popular fills the rail and excludes the current article.
    expect(await screen.findByRole('heading', { name: 'Most Popular' })).toBeInTheDocument();
    // "More in World" related band renders cross-links.
    expect(await screen.findByRole('heading', { name: 'More in World' })).toBeInTheDocument();
    // "World Two" is reserved for the author list.
    expect((await screen.findAllByRole('heading', { name: 'World Two' })).length).toBeGreaterThan(
      0,
    );
    // "More from Jane Reporter" lists the author's other story.
    expect(
      await screen.findByRole('heading', { name: 'More from Jane Reporter' }),
    ).toBeInTheDocument();
  });

  it('links to shared topics first without duplicating section or author cards', async () => {
    const main = makeArticle({ language: 'es', tags: ['UE', 'energía'] });
    const report = {
      ...main,
      id: 'b',
      slug: 'mercado',
      title: 'Mercado',
      category: 'Markets' as const,
      tags: ['UE', 'Energía'],
    };
    const background = {
      ...main,
      id: 'c',
      slug: 'contexto',
      title: 'Contexto',
      tags: [' UE ', 'ue'],
    };
    const other = {
      ...main,
      id: 'd',
      slug: 'exterior',
      title: 'Exterior',
      tags: [],
      author: 'Another',
    };
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(
      paginate([
        main,
        background,
        report,
        other,
        { ...report, id: 'e', slug: 'duplicate' },
        { ...report, id: 'f', slug: 'other', title: 'Other', language: 'en' },
        { ...report, id: 'g', slug: 'private', title: 'Private', status: 'draft' },
      ]),
    );
    const { container } = renderPage('es');
    const nav = await screen.findByRole('navigation', { name: 'Noticias relacionadas' });
    expect(Array.from(nav.querySelectorAll('a'), (link) => link.getAttribute('href'))).toEqual([
      '/es/article/mercado',
      '/es/article/contexto',
    ]);
    expect(container.querySelectorAll('article a[href="/es/article/mercado"]')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Más en Mundo' })).toBeInTheDocument();
    expect(getArticles.mock.calls.every(([query]) => query?.tag === undefined)).toBe(true);
  });

  it.each([
    ['en', 'globalworldjournal'],
    ['es', 'gwj_es'],
  ] as const)('links articles in %s to their own social profiles', async (language, username) => {
    const main = makeArticle({ language });
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(paginate([main]));
    renderPage(language);
    expect(await screen.findByRole('link', { name: /Journal .*Instagram/ })).toHaveAttribute(
      'href',
      `https://www.instagram.com/${username}/`,
    );
    expect(screen.getByRole('link', { name: /Journal .*Threads/ })).toHaveAttribute(
      'href',
      `https://www.threads.com/@${username}`,
    );
  });

  it('Most Popular leads with the most read stories, and the view is reported once', async () => {
    // Its own id: a story is reported once per visit, across every test in this file.
    const main = makeArticle({ id: 'popular-main' });
    const latest = makeArticle({ id: 'new', slug: 'newest', title: 'Newest Story' });
    const read = makeArticle({ id: 'read', slug: 'most-read', title: 'Most Read Story' });
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(paginate([main, latest]));
    // The ranking includes the story on screen: it is left out of its own rail.
    getPopularArticles.mockResolvedValue({ data: [main, read] });

    renderPage();

    const rail = (await screen.findByRole('heading', { name: 'Most Popular' })).closest('section');
    await waitFor(() =>
      expect(
        Array.from(rail?.querySelectorAll('li') ?? []).map((item) => item.textContent),
      ).toEqual(['1Most Read Story', '2Newest Story']),
    );
    expect(getPopularArticles).toHaveBeenCalledWith('en', 7);
    expect(reportArticleView).toHaveBeenCalledTimes(1);
    expect(reportArticleView).toHaveBeenCalledWith('popular-main');
  });

  it('passes the active edition language when fetching rail/related articles', async () => {
    const main = makeArticle({ language: 'es', category: 'Markets' });
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(paginate([main]));

    renderPage('es');

    await screen.findByRole('heading', { name: 'The Lead Story' });

    await waitFor(() => {
      expect(getArticles).toHaveBeenCalled();
    });
    for (const call of getArticles.mock.calls) {
      expect(call[0]).toMatchObject({ language: 'es' });
    }
  });

  it('still renders the article when the rail/related data is empty', async () => {
    const main = makeArticle();
    getArticle.mockResolvedValue(main);
    getArticles.mockResolvedValue(paginate([main]));

    renderPage();

    expect(await screen.findByRole('heading', { name: 'The Lead Story' })).toBeInTheDocument();
    // No other stories → no related band, no Most Popular, but no crash.
    expect(screen.queryByRole('heading', { name: 'More in World' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Most Popular' })).not.toBeInTheDocument();
  });
});

describe('ArticlePage reader extras', () => {
  beforeEach(() => {
    getArticle.mockReset();
    getArticles.mockReset();
    getArticles.mockResolvedValue(paginate([]));
    getPopularArticles.mockResolvedValue({ data: [] });
  });

  it('shows reading time, the update time, corrections, topics and sharing', async () => {
    getArticle.mockResolvedValueOnce(
      makeArticle({
        body: Array.from({ length: 460 }, () => 'word').join(' '),
        publishedAt: '2026-06-23T12:00:00.000Z',
        updatedAt: '2026-06-24T09:30:00.000Z',
        tags: ['NATO', 'Ukraine'],
        corrections: [
          { at: '2026-06-24T09:30:00.000Z', text: 'An earlier version misstated the date.' },
        ],
      }),
    );
    renderPage();

    expect(await screen.findByText('· 2 min read')).toBeInTheDocument();
    expect(screen.getByText(/^Updated June 24, 2026/)).toBeInTheDocument();
    expect(screen.getByText('An earlier version misstated the date.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ukraine' }).getAttribute('href')).toBe('/tag/Ukraine');
    const onX = screen.getByRole('link', { name: 'Share on X' });
    expect(onX.getAttribute('href')).toContain(encodeURIComponent('/article/lead-story'));
  });

  it('keeps captions with standalone or linked photos and permits inline images in text', async () => {
    getArticle.mockResolvedValueOnce(
      makeArticle({
        body: [
          '![Port](/port.jpg "The port at sunrise")',
          '[![Bridge](/bridge.jpg "A new bridge")](/article/bridge)',
          'See ![Map](/map.jpg) for details.',
        ].join('\n\n'),
      }),
    );
    renderPage();

    const port = await screen.findByRole('img', { name: 'Port' });
    expect(port.closest('p')).toBeNull();
    expect(port.closest('figure')).toHaveTextContent('The port at sunrise');
    const bridge = screen.getByRole('link', { name: 'Bridge' });
    expect(bridge.closest('figure')).toHaveTextContent('A new bridge');
    expect(screen.getByRole('img', { name: 'Map' }).closest('p')).toHaveTextContent('for details.');
  });

  it('formats dates and the section in the edition language', async () => {
    getArticle.mockResolvedValueOnce(makeArticle({ language: 'es' }));
    renderPage('es');
    expect(await screen.findByText('· 23 de junio de 2026')).toBeInTheDocument();
    expect(screen.getByText('· Mundo')).toBeInTheDocument();
  });
});

describe('ArticlePage with the article embedded by the server', () => {
  it('renders at once from the seeded cache, without fetching the article again', () => {
    getArticle.mockReset();
    getArticles.mockReset();
    getArticles.mockResolvedValue(paginate([]));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    client.setQueryData(['article', 'lead-story'], makeArticle());
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/article/lead-story']}>
          <LanguageProvider lang="en">
            <Routes>
              <Route path="/article/:slug" element={<ArticlePage />} />
            </Routes>
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Synchronously on the first render: no skeleton, no request.
    expect(screen.getByRole('heading', { level: 1, name: 'The Lead Story' })).toBeInTheDocument();
    expect(getArticle).not.toHaveBeenCalled();
  });
});
