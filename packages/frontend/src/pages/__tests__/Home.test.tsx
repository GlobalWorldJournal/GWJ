import { describe, it, expect } from 'vitest';
import type { Article } from '@gwj/shared-types';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LanguageProvider } from '../../lib/i18n';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useActiveLocale } from '../../lib/locale';
import { Home } from '../Home';
import { isFresh, sortForHome, spaceHeadlines } from '../../lib/homeOrder';

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'a',
    slug: 'a-story',
    title: 'A Story',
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

describe('sortForHome', () => {
  it('leads with the newest story, not the one an old seed script happened to rank highest', () => {
    const oldFeatured = makeArticle({
      id: 'old',
      title: 'Old Featured Seed Story',
      featured: 52,
      publishedAt: '2026-06-23T12:00:00.000Z',
    });
    const freshUnfeatured = makeArticle({
      id: 'fresh',
      title: 'Fresh Unfeatured Story',
      featured: 0,
      publishedAt: '2026-10-10T15:35:47.000Z',
    });

    const sorted = sortForHome([oldFeatured, freshUnfeatured]);

    expect(sorted.map((a) => a.id)).toEqual(['fresh', 'old']);
  });

  it('can lead with different stories in two editions despite identical timestamps across editions', () => {
    const older = makeArticle({ id: 'older', publishedAt: '2026-10-10T12:00:00Z', featured: 0 });
    const newer = makeArticle({ id: 'newer', publishedAt: '2026-10-10T13:00:00Z', featured: 0 });
    expect(sortForHome([older, newer])[0]?.id).toBe('newer');
    expect(
      sortForHome([
        { ...older, language: 'es', featured: 1 },
        { ...newer, language: 'es' },
      ])[0]?.id,
    ).toBe('older');
  });

  it('caps priority even for a very high manually selected rank', () => {
    const old = makeArticle({ id: 'old', publishedAt: '2026-10-10T12:00:00Z', featured: 99 });
    const fresh = makeArticle({ id: 'fresh', publishedAt: '2026-10-10T16:00:00Z', featured: 0 });
    expect(sortForHome([old, fresh])[0]?.id).toBe('fresh');
  });

  it('still uses featured as a tiebreak between stories published at the same moment', () => {
    const sameMinute = '2026-10-10T15:35:47.000Z';
    const lowRank = makeArticle({
      id: 'low',
      title: 'Low Rank Story',
      featured: 0,
      publishedAt: sameMinute,
    });
    const highRank = makeArticle({
      id: 'high',
      title: 'High Rank Story',
      featured: 5,
      publishedAt: sameMinute,
    });

    const sorted = sortForHome([lowRank, highRank]);

    expect(sorted.map((a) => a.id)).toEqual(['high', 'low']);
  });

  it('falls back to createdAt when publishedAt is null (a draft that was later force-published without it)', () => {
    const earlier = makeArticle({
      id: 'earlier',
      publishedAt: null,
      createdAt: '2026-10-01T00:00:00.000Z',
    });
    const later = makeArticle({
      id: 'later',
      publishedAt: null,
      createdAt: '2026-10-09T00:00:00.000Z',
    });

    const sorted = sortForHome([earlier, later]);

    expect(sorted.map((a) => a.id)).toEqual(['later', 'earlier']);
  });

  it('does not mutate the array it was given', () => {
    const first = makeArticle({ id: 'first', publishedAt: '2026-06-23T12:00:00.000Z' });
    const second = makeArticle({ id: 'second', publishedAt: '2026-10-10T12:00:00.000Z' });
    const original = [first, second];

    sortForHome(original);

    expect(original.map((a) => a.id)).toEqual(['first', 'second']);
  });
});

describe('spaceHeadlines', () => {
  const now = Date.parse('2026-06-23T16:00:00Z');
  const lead = makeArticle({
    id: 'lead',
    featured: 1,
    title: 'Micron shares fall as Bank of Japan raises rates',
    tags: ['Micron', 'Bank of Japan'],
  });
  const followup = makeArticle({
    id: 'followup',
    title: 'Micron shares fall as investors weigh AI demand',
    tags: ['Micron', 'AI'],
  });
  const court = makeArticle({ id: 'court', title: 'Court sets a date for hearings' });
  const vote = makeArticle({ id: 'vote', title: 'Senators approve new budget', featured: 2 });
  const film = makeArticle({
    id: 'film',
    title: 'New film studio opens in Perth',
    tags: ['Perth'],
  });
  const group = [lead, court, followup, vote];

  it('moves a clear repeat to the first brief and retains every story in the edition', () => {
    const bank = makeArticle({ id: 'bank', title: 'Japan raises rates', tags: ['Bank of Japan'] });
    const original = [...group, bank, film];
    expect(spaceHeadlines(original, now)).toEqual([lead, court, vote, film, followup, bank]);
    expect(original).toEqual([...group, bank, film]);
  });

  it('preserves regional priorities and distinct events even with very similar wording', () => {
    const batet = makeArticle({
      language: 'es',
      title: 'Albert Batet renuncia a su escaño en el Parlament de Cataluña',
      tags: ['Albert Batet', 'Parlament'],
    });
    const puigdemont = makeArticle({
      language: 'es',
      title: 'Carles Puigdemont renuncia a su escaño en el Parlament de Cataluña',
      tags: ['Carles Puigdemont', 'Parlament'],
    });
    const local = [
      batet,
      puigdemont,
      ...[court, vote, film].map((story) =>
        makeArticle({
          ...story,
          language: 'es',
        }),
      ),
    ];
    expect(spaceHeadlines(local, now)).toEqual(local);
    const ranked = [lead, court, { ...followup, featured: 1 }, vote, film];
    expect(spaceHeadlines(ranked, now)).toEqual(ranked);
  });

  it('does not pull in a stale brief or another edition when no replacement qualifies', () => {
    const scarce = [
      ...group,
      makeArticle({ ...film, publishedAt: '2026-06-22T09:00:00Z' }),
      makeArticle({ ...film, language: 'fr' }),
    ];
    expect(spaceHeadlines(scarce, now)).toEqual(scarce);
    expect(spaceHeadlines(group, now)).toEqual(group);
  });
});

describe('isFresh', () => {
  const now = Date.parse('2026-10-10T15:35:47.000Z');

  it('a story from today is fresh', () => {
    const today = makeArticle({ publishedAt: '2026-10-10T12:00:00.000Z' });
    expect(isFresh(today, now)).toBe(true);
  });

  it('a story from months ago (old seed data) is not fresh, however high its featured rank', () => {
    const seeded = makeArticle({ publishedAt: '2026-06-23T12:00:00.000Z', featured: 52 });
    expect(isFresh(seeded, now)).toBe(false);
  });

  it('a story right at the edge of the window is still fresh; just past it is not', () => {
    const sevenDaysAgo = makeArticle({ publishedAt: '2026-10-03T15:35:47.000Z' });
    const eightDaysAgo = makeArticle({ publishedAt: '2026-10-02T15:35:47.000Z' });
    expect(isFresh(sevenDaysAgo, now)).toBe(true);
    expect(isFresh(eightDaysAgo, now)).toBe(false);
  });

  it('falls back to createdAt when publishedAt is null', () => {
    const recentDraft = makeArticle({ publishedAt: null, createdAt: '2026-10-09T00:00:00.000Z' });
    expect(isFresh(recentDraft, now)).toBe(true);
  });
});

describe('front page reading order', () => {
  it('puts the priority story before the side column even when the API returns it last', () => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    const photo = { url: 'https://cdn.example.test/image.jpg', alt: 'Street at night' };
    const primary = makeArticle({
      id: 'lead',
      title: 'Lead story',
      slug: 'lead',
      publishedAt: '2026-06-24T12:00:00.000Z',
      heroImage: photo,
    });
    const secondary = makeArticle({ title: 'Second story', heroImage: photo });
    client.setQueryData(['articles', 'home', 'en'], { data: [secondary, primary] });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LanguageProvider>
            <Home />
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const [first, second] = container.querySelectorAll('article');
    expect(first?.querySelector('h2')).toHaveTextContent('Lead story');
    expect(first?.querySelector('img')).toHaveAttribute('fetchpriority', 'high');
    expect(second?.querySelector('h3')).toHaveTextContent('Second story');
    expect(container.querySelectorAll('img[fetchpriority="high"]')).toHaveLength(1);
  });
});

function EditionHome() {
  const language = useActiveLocale();
  return (
    <LanguageProvider lang={language}>
      <LanguageSwitcher />
      <Home />
    </LanguageProvider>
  );
}

describe('edition changes', () => {
  it('switches the lead, most-read stories and article links together on desktop and mobile', () => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    for (const language of ['en', 'es', 'fr'] as const) {
      const row = makeArticle({
        id: language,
        language,
        title: `Latest ${language}`,
        slug: `latest-${language}`,
        publishedAt: '2026-10-10T12:00:00Z',
      });
      const lead = makeArticle({
        id: `ranked-${language}`,
        language,
        title: `Ranked ${language}`,
        slug: `ranked-${language}`,
        featured: language === 'es' ? 2 : language === 'fr' ? 1 : 0,
        publishedAt: '2026-10-10T09:00:00Z',
      });
      const popular = makeArticle({
        id: `read-${language}`,
        language,
        title: `Read ${language}`,
        slug: `read-${language}`,
      });
      client.setQueryData(['articles', 'home', language], { data: [row, lead] });
      client.setQueryData(['articles', 'popular', language, 6], { data: [popular] });
    }
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EditionHome />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    function expectEdition(language: string, lead: string, previous?: string) {
      expect(document.documentElement.lang).toBe(language);
      expect(container.querySelector('article h2')).toHaveTextContent(lead);
      expect(screen.getByText(`Read ${language}`)).toBeInTheDocument();
      if (previous) expect(screen.queryByText(`Read ${previous}`)).toBeNull();
      const links = Array.from(container.querySelectorAll('a[href*="/article/"]'), (a) =>
        a.getAttribute('href'),
      );
      expect(links).toHaveLength(3);
      expect(
        links.every(
          (link) =>
            link?.startsWith(`${language === 'en' ? '' : `/${language}`}/article/`) &&
            link.endsWith(`-${language}`),
        ),
      ).toBe(true);
    }
    expectEdition('en', 'Latest en');
    fireEvent.click(screen.getByRole('link', { name: 'Español' }));
    expectEdition('es', 'Ranked es', 'en');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'fr' } });
    expectEdition('fr', 'Latest fr', 'es');
    fireEvent.click(screen.getByRole('link', { name: 'English' }));
    expectEdition('en', 'Latest en', 'fr');
  });
});
