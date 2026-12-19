import { describe, expect, it } from 'bun:test';
import type { Article } from '@gwj/shared-types';
import { newsletterStories } from '../newsletterIssue';

const cdn = 'https://cdn.example.test';
const now = new Date('2026-12-19T12:30:00Z');

function story(overrides: Partial<Article>): Article {
  return {
    title: 'Title',
    category: 'Politics',
    language: 'en',
    status: 'published',
    publishedAt: now.toISOString(),
    body: 'Body',
    ...overrides,
  } as Article;
}

function select(data: Article[], preview = false) {
  const pagination = { page: 1, limit: 8, total: data.length, totalPages: 1 };
  return newsletterStories({ list: async () => ({ data, pagination }) }, 'en', cdn, now, preview);
}

describe('newsletter story selection', () => {
  it('keeps the story order, picks a trusted inline image and removes external pixels', async () => {
    const url = `${cdn}/articles/issue.webp`;
    const external = 'https://external.example.test/pixel.png';
    const heroImage = { url, alt: 'Original', variants: [{ width: 400, url: external }] };
    const data = [
      story({ heroImage }),
      story({
        heroImage: { url: external, alt: '' },
        body: `![External](${external})\n\n![The scene](${url} "Details")`,
      }),
      story({ body: `![External](${external})` }),
    ];
    const result = await select(data);
    expect(result.map((a) => a.heroImage)).toEqual([
      { url, alt: 'Original', variants: [] },
      { url, alt: 'The scene' },
      undefined,
    ]);
    expect(heroImage.variants).toHaveLength(1);
  });

  it('retains the latest three and makes room for other sections without going over eight', async () => {
    const news = Array.from({ length: 9 }, (_, i) => story({ id: String(i) }));
    expect((await select(news)).map((a) => a.id)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    const mixed = [
      ...news,
      story({ id: 'world', category: 'World' }),
      story({ id: 'tech', category: 'Tech' }),
      story({ id: 'business', category: 'Business' }),
      story({ id: 'arts', category: 'Arts' }),
      story({ id: 'markets', category: 'Markets' }),
      story({ id: 'old', category: 'Opinion', publishedAt: '2026-10-01T00:00:00Z' }),
    ];
    expect((await select(mixed)).map((a) => a.id)).toEqual([
      '0',
      '1',
      '2',
      'world',
      'tech',
      'business',
      'arts',
      'markets',
    ]);
  });

  it('only shows published stories of this edition and never sends the sample archive', async () => {
    const yesterday = story({ publishedAt: '2026-12-18T00:30:00Z' });
    const old = story({ publishedAt: '2026-12-18T00:29:59Z' });
    const data = [
      story({ language: 'es' }),
      story({ status: 'draft' }),
      story({ publishedAt: null }),
      old,
    ];
    expect(await select(data)).toEqual([]);
    expect(await select(data, true)).toEqual([{ ...old, heroImage: undefined }]);
    expect(await select([yesterday, ...data], true)).toEqual([
      { ...yesterday, heroImage: undefined },
    ]);
  });
});
