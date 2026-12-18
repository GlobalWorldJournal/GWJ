import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  GOOGLE_PREFERRED_SOURCE_URL,
  MENTION_PROFILE_URL,
  TELEGRAM_CHANNEL_URL,
} from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { Footer } from '../Footer';

function renderFooter(lang: 'en' | 'es' | 'fr') {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[lang === 'en' ? '/' : `/${lang}`]}>
        <LanguageProvider lang={lang}>
          <Footer />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Footer groups', () => {
  it('toggles independent mobile groups without duplicating or unmounting edition links', () => {
    renderFooter('es');
    const buttons = screen.getAllByRole('button', { expanded: false });
    expect(buttons).toHaveLength(5);
    const sections = screen.getByRole('button', { name: 'Secciones' });
    const service = screen.getByRole('button', { name: 'Atención al cliente' });
    const list = document.getElementById(sections.getAttribute('aria-controls') ?? '');
    const world = screen.getByRole('link', { name: 'Mundo' });
    expect(list).toContainElement(world);
    expect(list).toHaveClass('hidden', 'sm:flex');

    fireEvent.click(sections);
    expect(sections).toHaveAttribute('aria-expanded', 'true');
    expect(list).not.toHaveClass('hidden');
    expect(world).toHaveAttribute('href', '/es/world');
    fireEvent.click(service);
    expect(screen.getByRole('link', { name: 'Contáctanos' })).toHaveAttribute(
      'href',
      '/es/contact',
    );
    fireEvent.click(sections);
    expect(service).toHaveAttribute('aria-expanded', 'true');
    expect(sections).toHaveAttribute('aria-expanded', 'false');
    expect(list).toHaveClass('hidden', 'sm:flex');
    expect(screen.getByRole('link', { name: 'Mundo' })).toBe(world);
  });
});

describe('Footer social links', () => {
  it.each([
    ['en', 'on', 'globalworldjournal'],
    ['es', 'en', 'gwj_es'],
    ['fr', 'sur', 'globalworldjournal'],
  ] as const)(
    'keeps both official profiles outside collapsed groups in %s',
    (lang, preposition, username) => {
      renderFooter(lang);
      const profiles = {
        Instagram: `https://www.instagram.com/${username}/`,
        Threads: `https://www.threads.com/@${username}`,
      };
      for (const [platform, url] of Object.entries(profiles)) {
        const name = `The Global World Journal ${preposition} ${platform}`;
        const link = screen.getByRole('link', { name });
        expect(link).toHaveAttribute('href', url);
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(link.closest('.hidden')).toBeNull();
        expect(link).toHaveClass('size-11');
        expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      }
    },
  );

  it('links the Telegram channel and the Mention profile as named icons in a new tab', () => {
    renderFooter('en');
    const telegram = screen.getByRole('link', { name: 'The Global World Journal on Telegram' });
    const mention = screen.getByRole('link', { name: 'The Global World Journal on Mention' });
    expect(telegram.getAttribute('href')).toBe(TELEGRAM_CHANNEL_URL);
    expect(mention.getAttribute('href')).toBe('https://mention.org/@gwj');
    expect(mention.getAttribute('href')).toBe(MENTION_PROFILE_URL);
    for (const link of [telegram, mention]) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('links the Google preferred-source page for globalworldjournal.com', () => {
    renderFooter('en');
    const google = screen.getByRole('link', {
      name: 'Add The Global World Journal as a preferred source on Google',
    });
    expect(google.getAttribute('href')).toBe(GOOGLE_PREFERRED_SOURCE_URL);
    expect(google.getAttribute('href')).toBe(
      'https://www.google.com/preferences/source?q=globalworldjournal.com',
    );
    expect(google.getAttribute('target')).toBe('_blank');
    expect(google.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('names the icons in the edition language', () => {
    renderFooter('fr');
    expect(screen.getByRole('link', { name: 'The Global World Journal sur Mention' })).toBeTruthy();
  });
});
