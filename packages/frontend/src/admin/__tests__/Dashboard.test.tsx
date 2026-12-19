import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Article, PaginatedArticles } from '@gwj/shared-types';
import { AuthContext, type AuthState } from '../useAuth';

const getAdminArticles = vi.fn<(...args: unknown[]) => Promise<PaginatedArticles>>();

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, getAdminArticles: (...args: unknown[]) => getAdminArticles(...args) };
});

const { Dashboard } = await import('../Dashboard');

const article: Article = {
  id: 'a1',
  slug: 'story',
  title: 'A Story',
  category: 'World',
  language: 'es',
  author: 'Ana',
  body: 'Body',
  status: 'draft',
  featured: 0,
  tags: [],
  seo: {},
  publishedAt: null,
  createdAt: '2026-10-10T10:00:00.000Z',
  updatedAt: '2026-10-10T10:00:00.000Z',
};

const authValue: AuthState = {
  token: 'jwt',
  user: { username: 'nate', role: 'admin' },
  isAuthenticated: true,
  signIn: vi.fn(),
  signOut: vi.fn(),
};

function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <AuthContext.Provider value={authValue}>
          <Routes>
            <Route
              path="/admin"
              element={
                <>
                  <Dashboard />
                  <Location />
                </>
              }
            />
          </Routes>
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  getAdminArticles.mockReset();
  getAdminArticles.mockResolvedValue({
    data: [article],
    pagination: { page: 2, limit: 25, total: 60, totalPages: 3 },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Dashboard social accounts', () => {
  it('requests a private Telegram digest only on selection and only from fresh news in that edition', async () => {
    const at = Date.now();
    const story = (id: string, minutes: number, fields: Partial<Article> = {}) => ({
      ...article,
      id,
      title: id,
      slug: id,
      status: 'published',
      publishedAt: new Date(at - minutes * 60_000).toISOString(),
      ...fields,
    });
    const data = [
      story('outside', 1441),
      story('ahead', -30),
      story('not-live', 5, { status: 'draft' }),
      story('other', 8, { language: 'en' }),
      story('newest', 1),
      story('second', 2),
      story('third', 3),
      story('fourth', 4),
      story('fifth', 5),
      story('tech', 10, { category: 'Tech' }),
      story('arts', 12, { category: 'Arts' }),
    ];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(
        Response.json({
          data,
          pagination: { total: data.length, page: 1, limit: 30, totalPages: 1 },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    fireEvent.click(screen.getByRole('button', { name: 'Social deliveries' }));
    await screen.findByText('No recent deliveries match this selection.');
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Resumen en español' }));
    const download = await screen.findByRole('link', { name: 'Download Telegram digest' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[1].method).toBe('GET');
    const draft = decodeURIComponent(download.getAttribute('href') ?? '');
    expect(draft).toContain('Últimas 24 horas');
    expect(draft).toContain('1. newest');
    expect(draft).toContain('2. tech');
    expect(draft).toContain('3. arts');
    expect(draft).toContain('/es/article/arts?utm_source=telegram&utm_medium=digest');
    expect(draft).not.toMatch(/outside|ahead|not-live|other|fourth|fifth/);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(at + 16 * 60_000);
    try {
      fireEvent.click(download);
      expect(screen.getByText(/Draft expired/)).toBeInTheDocument();
      expect(download).not.toBeInTheDocument();
    } finally {
      clock.mockRestore();
    }
  });

  it('surfaces older posts affected by corrections and keeps the channel and edition filters', async () => {
    const correction = { at: '2026-12-18T15:04:00.000Z', text: 'El dato correcto es el 2%.' };
    const row = {
      channel: 'threads',
      language: 'es',
      title: 'Sube la bolsa',
      path: '/es/article/sube-la-bolsa',
      correction,
    };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ data: [], corrections: [row] }));
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    fireEvent.click(screen.getByRole('button', { name: 'Social deliveries' }));
    const panel = within(await screen.findByRole('region', { name: 'Corrections to review' }));
    expect(panel.getByText(correction.text)).toBeInTheDocument();
    expect(panel.getByRole('link', { name: row.title })).toHaveAttribute('href', row.path);
    expect(panel.getByRole('link', { name: 'Threads · @gwj_es' })).toHaveAttribute(
      'href',
      'https://www.threads.com/@gwj_es',
    );
    fireEvent.change(screen.getByLabelText('Delivery format'), { target: { value: 'instagram' } });
    expect(screen.queryByText(correction.text)).toBeNull();
    fireEvent.change(screen.getByLabelText('Delivery format'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Delivery edition'), { target: { value: 'en' } });
    expect(screen.queryByText(correction.text)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('loads delivery history on demand, filters the snapshot and distinguishes expired stories', async () => {
    const story = {
      channel: 'instagram-story',
      language: 'es',
      title: 'Una noticia',
      path: '/es/article/una-noticia',
      status: 'confirmed',
      createdAt: '2024-12-18T14:00:00.000Z',
      confirmedAt: '2024-12-18T14:10:02.000Z',
      nextAttemptAt: null,
    };
    const retry = {
      ...story,
      title: 'World headline',
      language: 'en',
      path: '/article/world-headline',
      status: 'retrying',
      confirmedAt: null,
      nextAttemptAt: '2024-12-18T14:15:00.000Z',
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [
            story,
            retry,
            { ...retry, channel: 'instagram', status: 'pending' },
            { ...story, channel: 'instagram' },
            {
              ...story,
              channel: 'threads',
              status: 'review',
              confirmedAt: null,
              title: null,
              path: null,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    expect(fetch).not.toHaveBeenCalled();
    const toggle = screen.getByRole('button', { name: 'Social deliveries' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const list = within(await screen.findByRole('region', { name: 'Recent social deliveries' }));
    await list.findByText('No recent deliveries match this selection.');
    expect(list.getByLabelText('Delivery period')).toHaveValue('recent');
    fireEvent.click(list.getByRole('button', { name: 'Show 5 older deliveries' }));
    await list.findByText('Needs review');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/api\/admin\/social\/deliveries\?corrections=1$/),
      expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer jwt' } }),
    );
    expect(list.getByRole('status')).toHaveTextContent(
      '5 shown · 2 confirmed · 2 pending · 1 for review',
    );
    expect(list.getByText('Article unavailable')).toBeInTheDocument();
    expect(list.getByText(/Retry due/)).toHaveTextContent('18 Dec 2024, 14:15');
    expect(list.getByText(/^Due/)).toHaveTextContent('18 Dec 2024, 14:15');
    expect(list.getByText('Confirmed · Over 24h ago')).toBeInTheDocument();
    expect(list.queryByRole('link', { name: /View @.+ Stories/ })).toBeNull();
    expect(list.queryByText(/\blive\b/i)).toBeNull();
    fireEvent.change(list.getByLabelText('Delivery format'), {
      target: { value: 'instagram-story' },
    });
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(list.getByLabelText('Delivery edition'), { target: { value: 'es' } });
    expect(list.getAllByRole('listitem')).toHaveLength(1);
    expect(list.getByText('@gwj_es')).toBeInTheDocument();
    expect(list.getByRole('link', { name: 'Una noticia' })).toHaveAttribute(
      'href',
      '/es/article/una-noticia',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(list.getByRole('button', { name: 'Refresh deliveries' }));
    await list.findByText('No recent deliveries match this selection.');
    expect(fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Recent social deliveries' })).toBeNull();
  });

  it('links recent confirmed Stories to their own edition only', async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const story = {
      channel: 'instagram-story',
      language: 'es',
      title: 'Gran estreno',
      path: '/es/article/gran-estreno',
      status: 'confirmed',
      createdAt: recent,
      confirmedAt: recent,
      nextAttemptAt: null,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        Response.json({
          data: [
            story,
            { ...story, language: 'en', title: 'Opening night', path: '/article/opening-night' },
            { ...story, channel: 'instagram' },
            {
              ...story,
              status: 'pending',
              confirmedAt: null,
              nextAttemptAt: recent,
              title: 'Próximo',
              path: '/es/article/proximo',
            },
          ],
        }),
      ),
    );
    renderAt('/admin');
    await screen.findByText('A Story');
    fireEvent.click(screen.getByRole('button', { name: 'Social deliveries' }));
    const list = within(await screen.findByRole('region', { name: 'Recent social deliveries' }));
    const links = await list.findAllByRole('link', { name: /View @.+ Stories/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://www.instagram.com/stories/gwj_es/',
      'https://www.instagram.com/stories/globalworldjournal/',
    ]);
  });

  it('shows a generic error on invalid delivery data or a server failure', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [
            {
              channel: 'threads',
              language: 'es',
              status: 'confirmed',
              title: 'Unsafe headline',
              path: '//external.invalid/article/one',
              createdAt: '2024-12-18T14:00:00.000Z',
              confirmedAt: '2024-12-18T14:10:02.000Z',
              nextAttemptAt: null,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: 'Sensitive provider details' }, { status: 503 }),
      );
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    fireEvent.click(screen.getByRole('button', { name: 'Social deliveries' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Unable to load deliveries/);
    expect(screen.queryByText('Unsafe headline')).toBeNull();
    const refresh = screen.getByRole('button', { name: 'Refresh deliveries' });
    fireEvent.click(refresh);
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Sensitive provider details/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/Unable to load deliveries/);
  });

  it('only checks on request, authenticates a GET and never equates verification with posting', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ instagram: 'verified', threads: 'disabled' }))
      .mockResolvedValueOnce(
        Response.json({ instagram: 'wrong_account', threads: 'missing_credentials' }),
      )
      .mockResolvedValueOnce(Response.json({ instagram: 'unverified', threads: 'verified' }))
      .mockResolvedValueOnce(Response.json({ instagram: 'invalid', threads: 'verified' }));
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    expect(fetch).not.toHaveBeenCalled();
    const check = screen.getByRole('button', { name: 'Check Instagram and Threads' });
    fireEvent.click(check);
    await screen.findByText(/Account identity verified/);
    expect(screen.getByText(/Publishing disabled/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'English · @globalworldjournal' })).toHaveTextContent(
      'Account identity verified',
    );
    const spanish = screen.getByRole('region', { name: 'Español · @gwj_es' });
    expect(spanish).toHaveTextContent('Spanish account checks are unavailable');
    expect(spanish).not.toHaveTextContent('verified');
    expect(screen.getByText(/sends no posts/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/api\/admin\/social\/status$/),
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer jwt' },
      }),
    );
    fireEvent.click(check);
    await screen.findByText(/Different account connected/);
    expect(screen.getByText(/Missing credentials/)).toBeInTheDocument();
    fireEvent.click(check);
    await screen.findByText(/Could not verify identity/);
    fireEvent.click(check);
    await screen.findByText(/Account check failed/);
    expect(screen.queryByText(/Account identity verified/)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('checks both editions with one request and keeps each platform result on its own profile', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          instagram: 'verified',
          threads: 'disabled',
          es: { instagram: 'wrong_account', threads: 'unverified' },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          instagram: 'verified',
          threads: 'verified',
          es: { instagram: 'verified', threads: 'invalid' },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    renderAt('/admin');
    await screen.findByText('A Story');
    expect(fetch).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Check Instagram and Threads' });
    fireEvent.click(button);
    const english = await screen.findByRole('region', { name: 'English · @globalworldjournal' });
    const spanish = screen.getByRole('region', { name: 'Español · @gwj_es' });
    expect(within(english).getByText(/Account identity verified/)).toHaveTextContent('Instagram');
    expect(within(english).getByText(/Publishing disabled/)).toHaveTextContent('Threads');
    expect(within(spanish).getByText(/Different account connected/)).toHaveTextContent('Instagram');
    expect(within(spanish).getByText(/Could not verify identity/)).toHaveTextContent('Threads');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/api\/admin\/social\/status$/),
      expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer jwt' } }),
    );
    fireEvent.click(button);
    await screen.findByText(/Account check failed/);
    expect(screen.queryByText(/Account identity verified/)).toBeNull();
    expect(screen.queryByText(/Different account connected/)).toBeNull();
  });
});

describe('Dashboard filters', () => {
  it('reads its filters from the URL (ignoring unknown values) and pages through results', async () => {
    renderAt('/admin?status=draft&language=es&category=Nope&q=budget&page=2');
    await screen.findByText('A Story');
    expect(getAdminArticles).toHaveBeenCalledWith(
      'jwt',
      {
        status: 'draft',
        language: 'es',
        category: undefined,
        q: 'budget',
        page: 2,
        sort: 'latest',
        limit: 25,
      },
      expect.anything(),
    );
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Older →' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('page=3'));
  });

  it('changing a filter goes back to the first page', async () => {
    renderAt('/admin?page=2');
    await screen.findByText('A Story');
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: 'fr' } });
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('?language=fr'));
  });

  it('an editor sees no delete action and no newsroom-management links', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/admin']}>
          <AuthContext.Provider value={{ ...authValue, user: { username: 'ana', role: 'editor' } }}>
            <Routes>
              <Route path="/admin" element={<Dashboard />} />
            </Routes>
          </AuthContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('A Story');
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check Instagram and Threads' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Social deliveries' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reader engagement' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'People' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Agent Tokens' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Account' })).toBeInTheDocument();
  });
});
