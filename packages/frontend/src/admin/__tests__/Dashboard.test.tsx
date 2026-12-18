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
    expect(screen.queryByRole('button', { name: 'Reader engagement' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'People' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Agent Tokens' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Account' })).toBeInTheDocument();
  });
});
