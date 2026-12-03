import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  GOOGLE_PREFERRED_SOURCE_URL,
  MENTION_PROFILE_URL,
  TELEGRAM_CHANNEL_URL,
} from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { Footer } from '../Footer';

function renderFooter(lang: 'en' | 'fr') {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LanguageProvider lang={lang}>
          <Footer />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Footer social links', () => {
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
