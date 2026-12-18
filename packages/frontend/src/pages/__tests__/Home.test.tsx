import { describe, it, expect } from 'vitest';
import type { Article } from '@gwj/shared-types';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LanguageProvider } from '../../lib/i18n';
import { Home, isFresh, sortForHome } from '../Home';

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
