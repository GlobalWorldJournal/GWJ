import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Language, PublicArticle } from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { localizePath } from '../../lib/locale';
import { ArticlePage } from '../ArticlePage';
import { TagPage } from '../TagPage';
import { Library } from '../Library';
import { SectionNav } from '../../components/SectionNav';
import { speechChunks } from '../../lib/narration';

const { getArticles } = vi.hoisted(() => ({ getArticles: vi.fn() }));
vi.mock('../../lib/api', async () => ({
  ...(await vi.importActual<typeof import('../../lib/api')>('../../lib/api')),
  getArticles,
  getPopularArticles: async () => ({ data: [] }),
  reportArticleView: vi.fn(),
  reportEngagement: vi.fn(),
  getNewsletterStatus: async () => ({ accepting: false }),
}));

const main: PublicArticle = {
  id: 'main',
  slug: 'mercados',
  title: 'El mercado',
  category: 'Markets',
  language: 'es',
  author: 'Ana',
  body: 'Una [ronda](/article/otra) de **inversión**.',
  tags: ['México', 'Micron'],
  status: 'published',
  featured: 0,
  seo: {},
  publishedAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  createdAt: '2026-12-01T11:00:00.000Z',
  corrections: [{ at: '2026-12-02T11:00:00.000Z', text: 'El jueves.' }],
};
const related = { ...main, id: 'second', title: 'El peso', slug: 'peso', tags: ['MÉXICO'] };
function page(path = '/article/mercados', lang: Language = 'es') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(['article', main.slug], main);
  getArticles.mockResolvedValue({
    data: [
      related,
      { ...related, id: 'wrong', title: 'Wrong edition', slug: 'english', language: 'en' },
      { ...related, id: 'draft', title: 'Privado', slug: 'privado', status: 'draft' },
      { ...related, id: 'other', title: 'Otra', slug: 'otra', tags: ['Nuevo México'] },
    ],
    pagination: { page: 1, limit: 50, totalPages: 1, total: 4 },
  });
  return render(
    <QueryClientProvider client={client}>
      <LanguageProvider lang={lang}>
        <MemoryRouter initialEntries={[localizePath(lang, path)]}>
          <SectionNav />
          <Routes>
            <Route path={localizePath(lang, '/article/:slug')} element={<ArticlePage />} />
            <Route path={localizePath(lang, '/tag/:tag')} element={<TagPage />} />
            <Route path={localizePath(lang, '/library')} element={<Library />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

const button = (name: string) => screen.getByRole('button', { name });
const link = (name: string) => screen.getByRole('link', { name });

describe('Reader library', () => {
  it('saves links only, matches recent coverage locally and supports removing individual items', async () => {
    page();
    fireEvent.click(button('Guardar'));
    expect(button('Guardado')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Seguir'));
    fireEvent.click(button('México'));
    expect(button('México')).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('gwj:library:v1:es')).not.toContain('inversión');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(link('Mi biblioteca'));
    expect(link('El mercado')).toHaveAttribute('href', '/es/article/mercados');
    expect(link('México')).toHaveAttribute('href', '/es/tag/M%C3%A9xico');
    expect(await screen.findByText('El peso')).toBeVisible();
    expect(screen.queryByText(/Wrong edition|Privado|Otra/)).toBeNull();
    expect(getArticles.mock.calls.every(([input]) => !input.tag && !input.q)).toBe(true);
    fireEvent.click(button('Quitar El mercado'));
    fireEvent.click(button('Dejar de seguir México'));
    expect(localStorage.getItem('gwj:library:v1:es')).toBeNull();
    expect(screen.queryByText('El peso')).toBeNull();
  });

  it('keeps editions separate, syncs tabs and handles tampered data or blocked writes', () => {
    localStorage.setItem(
      'gwj:library:v1:es',
      '{"topics":["../.."],"saved":[{"id":"1","slug":"../../admin","title":"Spoof"}]}',
    );
    page();
    expect(button('Guardar')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('Guardar'));
    expect(button('Guardado')).toBeVisible();
    localStorage.removeItem('gwj:library:v1:es');
    fireEvent(window, new StorageEvent('storage'));
    expect(button('Guardar')).toBeVisible();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded');
    });
    fireEvent.click(button('Guardar'));
    expect(button('Guardar')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent('almacenamiento');
  });

  it.each([
    ['en', 'My library'],
    ['fr', 'Ma bibliothèque'],
    ['es', 'Mi biblioteca'],
  ] as const)('routes to %s using localized navigation', (lang, name) => {
    localStorage.setItem('gwj:library:v1:es', JSON.stringify({ saved: [main], topics: [] }));
    page('/library', lang);
    expect(link(name)).toHaveAttribute('href', localizePath(lang, '/library'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(name);
    expect(Boolean(screen.queryByText(main.title))).toBe(lang === 'es');
  });

  it('follows a tag from its archive and links back to the exact label', async () => {
    page('/tag/M%C3%A9xico');
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir México' }));
    fireEvent.click(link('Mi biblioteca'));
    expect(link('México')).toHaveAttribute('href', '/es/tag/M%C3%A9xico');
  });

  it('retains the article, keyboard focus and corrections while suppressing surrounding modules', () => {
    page();
    const action = button('Concentración');
    action.focus();
    fireEvent.click(action);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('El jueves.')).toBeVisible();
    expect(document.activeElement).toBe(action);
    fireEvent.keyDown(action, { key: 'Escape' });
    expect(screen.getAllByRole('complementary')[0]).toBeVisible();
  });
});

function mockSpeech(voices: { lang: string; localService: boolean }[]) {
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak: vi.fn<(utterance: SpeechSynthesisUtterance) => void>(),
    cancel: vi.fn(),
  });
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    },
  );
  return synth;
}
describe('Article audio', () => {
  it('plays the article in order with a local voice, handles pause/resume and cancels on navigation', () => {
    const voice = { lang: 'es-MX', localService: true };
    const synth = mockSpeech([
      { lang: 'es-ES', localService: false },
      { lang: 'fr-FR', localService: true },
      voice,
    ]);
    page();
    expect(synth.speak).not.toHaveBeenCalled();
    fireEvent.click(button('Escuchar'));
    expect(synth.speak.mock.calls[0]?.[0]).toMatchObject({
      text: 'El mercado',
      voice,
      lang: 'es-MX',
    });
    act(() => {
      const first = synth.speak.mock.calls[0]?.[0];
      first?.onend?.(new Event('end') as SpeechSynthesisEvent);
    });
    expect(synth.speak.mock.calls[1]?.[0].text).toBe('Una ronda de inversión.');
    fireEvent.click(button('Pausar'));
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Reanudar'));
    expect(synth.speak.mock.calls[2]?.[0].text).toBe('Una ronda de inversión.');
    fireEvent.click(link('Mi biblioteca'));
    expect(synth.cancel).toHaveBeenCalledTimes(2);
  });

  it('times out without sending text to a cloud voice', () => {
    vi.useFakeTimers();
    const synth = mockSpeech([{ lang: 'es-ES', localService: false }]);
    page();
    fireEvent.click(button('Escuchar'));
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText(/voz en español/)).toBeVisible();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('can stop while waiting for a voice and start again when it arrives', () => {
    const voices: SpeechSynthesisVoice[] = [];
    const synth = mockSpeech(voices);
    page();
    fireEvent.click(button('Escuchar'));
    fireEvent.click(button('Parar'));
    voices.push({
      lang: 'es-ES',
      localService: true,
      default: true,
      name: 'Local',
      voiceURI: 'local',
    });
    act(() => {
      synth.dispatchEvent(new Event('voiceschanged'));
    });
    expect(synth.speak).not.toHaveBeenCalled();
    fireEvent.click(button('Escuchar'));
    expect(synth.speak).toHaveBeenCalledOnce();
    fireEvent.click(button('Parar'));
    expect(synth.cancel).toHaveBeenCalledOnce();
  });

  it('splits long paragraphs without losing words', () => {
    const text = `Un día. ${'oración '.repeat(100).trim()}`;
    const chunks = speechChunks(text);
    expect(chunks.join(' ')).toBe(text);
    expect(chunks.every((item) => item.length <= 180)).toBe(true);
  });
});
