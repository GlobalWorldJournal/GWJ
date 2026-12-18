import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Language } from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { NotFound } from '../../pages/NotFound';
import { Byline } from '../Byline';
import { Footer } from '../Footer';
import { Masthead } from '../Masthead';
import { SectionNav } from '../SectionNav';
import { WhatsNews } from '../WhatsNews';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.title = '';
});

function renderIn(lang: Language, children: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[lang === 'en' ? '/' : '/' + lang]}>
        <LanguageProvider lang={lang}>{children}</LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('reader chrome that used to be English-only', () => {
  it('the not-found page translates its kicker and sets the tab title and description', () => {
    renderIn('fr', <NotFound />);
    expect(screen.getByText('Erreur 404')).toBeTruthy();
    expect(document.title).toBe('Page introuvable — The Global World Journal');
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      'The Global World Journal — l’actualité mondiale indépendante.',
    );
  });

  it('the What’s News rail and footer copyright follow the edition', () => {
    const article = {
      id: 'a'.repeat(24),
      slug: 'x',
      title: 'Titre',
    } as unknown as Parameters<typeof WhatsNews>[0]['articles'][number];
    renderIn('es', <WhatsNews articles={[article]} />);
    expect(screen.getByRole('heading', { name: 'Lo esencial' })).toBeTruthy();
    cleanup();
    renderIn('fr', <Footer />);
    expect(screen.getByText(/Tous droits réservés\./)).toBeTruthy();
  });

  it('the reader names the home link, the language picker and the mega-menu topics', () => {
    renderIn(
      'es',
      <>
        <Masthead isFrontPage />
        <SectionNav compact />
      </>,
    );
    expect(screen.getByRole('link', { name: 'The Global World Journal — inicio' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Idioma' })).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole('link', { name: 'Tecnología' }).closest('li') as Element);
    expect(screen.getByRole('link', { name: 'Inteligencia artificial' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Artificial Intelligence' })).toBeNull();
  });

  it('preserves a guest credit without generating a link or portrait for a similar staff name', () => {
    const view = renderIn('es', <Byline author="Ines Valcarcel" showPortrait />);
    expect(screen.getByText('Por Ines Valcarcel')).toBeInTheDocument();
    expect(view.container.querySelector('a, img, [aria-hidden]')).toBeNull();
  });

  it('uses initials instead of requesting a missing portrait for Spanish pen names', () => {
    vi.stubEnv('VITE_CDN_BASE_URL', 'https://cdn.example.test');
    const view = renderIn('es', <Byline author="Inés Valcárcel" showPortrait />);
    expect(screen.getByRole('link', { name: 'Por Inés Valcárcel' })).toHaveAttribute(
      'href',
      '/es/author/ines-valcarcel',
    );
    expect(screen.getByText('IV')).toHaveAttribute('aria-hidden', 'true');
    expect(view.container.querySelector('img')).toBeNull();
  });

  it('keeps the shared portrait and displays the localized role', () => {
    vi.stubEnv('VITE_CDN_BASE_URL', 'https://cdn.example.test');
    const view = renderIn('es', <Byline author="Lucía Ferrer" showPortrait />);
    expect(view.container.querySelector('img')).toHaveAttribute(
      'src',
      'https://cdn.example.test/writers/luciaferrer.png',
    );
    expect(screen.getByText(/Periodista de asuntos políticos/)).toBeInTheDocument();
  });

  it('a byline gives the writer’s job title in the edition language', () => {
    renderIn('fr', <Byline author="Eleanor Vance" showPortrait />);
    expect(screen.getByText(/Correspondant senior marchés/)).toBeTruthy();
  });
});
