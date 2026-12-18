import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LanguageProvider } from '../../lib/i18n';
const getNewsletterStatus = vi.fn<() => Promise<{ accepting: boolean }>>();

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, getNewsletterStatus: () => getNewsletterStatus() };
});

const { SectionNav } = await import('../SectionNav');

beforeEach(() => {
  getNewsletterStatus.mockResolvedValue({ accepting: false });
});

function renderNav(path: string, lang: 'en' | 'es' | 'fr', compact = false) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider lang={lang}>
          <SectionNav compact={compact} />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SectionNav search', () => {
  it('is an icon link named for screen readers in the edition language, with no visible text', () => {
    renderNav('/', 'en');
    const link = screen.getByRole('link', { name: 'Search' });
    expect(link.getAttribute('href')).toBe('/search');
    expect(link.textContent).toBe('');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('localizes the name and the target in another edition', () => {
    renderNav('/es', 'es');
    const link = screen.getByRole('link', { name: 'Buscar' });
    expect(link.getAttribute('href')).toBe('/es/search');
  });
});

describe('SectionNav newsletter link', () => {
  it('points to the newsletter page, in the edition language, once sign-ups are open', async () => {
    getNewsletterStatus.mockResolvedValue({ accepting: true });
    renderNav('/es', 'es');
    fireEvent.click(screen.getByRole('button', { name: 'Secciones' }));
    const links = await screen.findAllByRole('link', { name: 'Recibe el boletín' });
    expect(links[0]?.getAttribute('href')).toBe('/es/newsletters');
  });

  it('is absent while sign-ups are closed', async () => {
    renderNav('/', 'en');
    await vi.waitFor(() => expect(getNewsletterStatus).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: 'Get the newsletter' })).toBeNull();
  });
});

describe('SectionNav branding and disclosures', () => {
  it('renders each section once, without repeating the masthead logo before scrolling', () => {
    renderNav('/es/tech', 'es');
    expect(screen.queryByRole('link', { name: 'The Global World Journal — inicio' })).toBeNull();
    const technology = screen.getByRole('link', { name: 'Tecnología' });
    expect(technology.getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('button', { name: 'Secciones' }));
    expect(screen.getAllByRole('link', { name: 'Tecnología' })).toHaveLength(1);
  });

  it('links the compact mark to the current edition', () => {
    renderNav('/fr/world', 'fr', true);
    const home = screen.getByRole('link', { name: 'The Global World Journal — accueil' });
    expect(home.getAttribute('href')).toBe('/fr');
    expect(home.querySelector('img')?.getAttribute('src')).toBe('/brand/gwj.svg');
  });

  it('restores focus on Escape and closes the drawer on navigation', () => {
    renderNav('/', 'en');
    const toggle = screen.getByRole('button', { name: 'Sections' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const world = screen.getByRole('link', { name: 'World' });
    world.focus();
    fireEvent.keyDown(world, { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    fireEvent.click(world);
    expect(screen.getByRole('button', { name: 'Sections' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(screen.getByRole('link', { name: 'World' }).getAttribute('aria-current')).toBe('page');
  });

  it('offers translated topics without hover and restores focus to the disclosure', () => {
    renderNav('/es', 'es');
    const trigger = screen.getByRole('button', { name: 'Temas · Tecnología' });
    fireEvent.click(trigger);
    const topic = screen.getByRole('link', { name: 'Inteligencia artificial' });
    expect(topic.getAttribute('href')).toBe('/es/search?q=Inteligencia%20artificial');
    topic.focus();
    fireEvent.keyDown(topic, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Inteligencia artificial' })).toBeNull();
  });

  it('dismisses open menus when a reader clicks outside or tabs away', () => {
    renderNav('/', 'en');
    const toggle = screen.getByRole('button', { name: 'Sections' });
    fireEvent.click(toggle);
    fireEvent.pointerDown(document.body);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const trigger = screen.getByRole('button', { name: 'Topics · World' });
    fireEvent.click(trigger);
    fireEvent.blur(trigger, { relatedTarget: screen.getByRole('link', { name: 'Business' }) });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
