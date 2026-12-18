import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, type Language } from '@gwj/shared-types';
import { LanguageProvider } from '../../lib/i18n';
import { localizePath } from '../../lib/locale';
import { SITE_NAME } from '../../lib/pageMeta';
import { SiteLayout } from '../SiteLayout';

function renderEdition(lang: Language, path = '/', accepting = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['newsletter', 'status'], { accepting });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[localizePath(lang, path)]}>
        <LanguageProvider lang={lang}>
          <SiteLayout />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('edition footer', () => {
  it.each([
    '/',
    '/article/story',
    '/newsletters/',
    '/newsletter/confirm',
    '/newsletter/unsubscribe',
  ])('does not add a second signup or interrupt the newsletter flow at %s', (path) => {
    renderEdition('es', path, true);
    expect(within(screen.getByRole('contentinfo')).queryByRole('textbox')).toBeNull();
  });

  it('keeps the signup on a section page', () => {
    renderEdition('fr', '/world', true);
    expect(within(screen.getByRole('contentinfo')).getByRole('textbox')).toHaveAttribute(
      'type',
      'email',
    );
  });
});

describe('edition masthead', () => {
  it.each(SUPPORTED_LANGUAGES)('uses a single home heading in %s with no section list', (lang) => {
    renderEdition(lang);
    const header = within(screen.getByRole('banner'));
    const title = header.getByRole('heading', { level: 1, name: SITE_NAME });
    expect(within(title).getByRole('img')).toHaveAttribute('src', '/brand/masthead.svg');
    expect(within(title).getByRole('link')).toHaveAttribute('href', localizePath(lang, '/'));
    expect(header.queryByRole('list')).toBeNull();
    const editions = header.getByRole('navigation');
    expect(within(editions).getByText(LANGUAGE_NAMES[lang])).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(header.getByRole('combobox')).toHaveValue(lang);
  });

  it('reserves h1 for the page and keeps the query and fragment across editions', () => {
    renderEdition('es', '/search?q=clima#results', true);
    const header = within(screen.getByRole('banner'));
    expect(header.queryByRole('heading')).toBeNull();
    expect(header.getByRole('link', { name: 'English' })).toHaveAttribute(
      'href',
      '/search?q=clima#results',
    );
    expect(header.getByRole('link', { name: 'Français' })).toHaveAttribute(
      'href',
      '/fr/search?q=clima#results',
    );
    expect(header.getByRole('link', { name: 'Recibe el boletín' })).toHaveAttribute(
      'href',
      '/es/newsletters',
    );
  });

  it('displays the compact logo only after scrolling past the masthead and cleans up', () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    type HeaderState = Pick<IntersectionObserverEntry, 'isIntersecting'> & {
      boundingClientRect: { bottom: number };
    };
    let notify: (entries: HeaderState[]) => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof notify) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const { unmount } = renderEdition('en');
    expect(observe).toHaveBeenCalledWith(screen.getByRole('banner'));
    const compact = () => screen.queryByRole('link', { name: 'The Global World Journal — home' });
    expect(compact()).toBeNull();
    act(() => notify([{ isIntersecting: false, boundingClientRect: { bottom: -1 } }]));
    expect(compact()).toHaveAttribute('href', '/');
    act(() => notify([{ isIntersecting: true, boundingClientRect: { bottom: 2 } }]));
    expect(compact()).toBeNull();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
