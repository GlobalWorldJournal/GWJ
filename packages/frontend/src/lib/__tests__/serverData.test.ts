import { describe, expect, it } from 'vitest';
import type { PublicArticle } from '@gwj/shared-types';
import {
  articleDataScript,
  listDataScript,
  readServerArticle,
  readServerList,
} from '../serverData';

const ARTICLE: PublicArticle = {
  id: 'a'.repeat(24),
  slug: 'a-story',
  title: 'A story about </script><script>alert(1)</script>',
  category: 'World',
  language: 'en',
  author: 'Ana',
  body: 'Body.',
  status: 'published',
  featured: 0,
  tags: [],
  seo: {},
  publishedAt: '2026-06-23T00:00:00.000Z',
  createdAt: '2026-06-23T00:00:00.000Z',
  updatedAt: '2026-06-23T00:00:00.000Z',
};

function documentWith(html: string): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><html><body>${html}</body></html>`,
    'text/html',
  );
}

describe('server-embedded article data', () => {
  it('round-trips, and article text cannot close the script element', () => {
    const script = articleDataScript(ARTICLE);
    expect(script).not.toContain('</script><script>');
    const doc = documentWith(script);
    expect(doc.querySelectorAll('script')).toHaveLength(1);
    expect(readServerArticle(doc)).toEqual(ARTICLE);
  });

  it('ignores a page without data, or with malformed data', () => {
    expect(readServerArticle(documentWith('<p>no data</p>'))).toBeNull();
    expect(
      readServerArticle(
        documentWith('<script type="application/json" id="gwj-article">{not json</script>'),
      ),
    ).toBeNull();
  });
});

describe('first-page reader data', () => {
  const page = {
    data: [{ ...ARTICLE, tags: ['EU/NATO'] }],
    pagination: { page: 1, limit: 20, total: 37, totalPages: 2 },
  };

  it('preserves page two and the exact query keys for React Query without inserting HTML', () => {
    const doc = documentWith(listDataScript({ kind: 'home', lang: 'en' }, page));
    expect(doc.querySelectorAll('script')).toHaveLength(1);
    expect(readServerList(doc)).toEqual({ key: ['articles', 'home', 'en'], data: page });
    const tag = listDataScript({ kind: 'tag', lang: 'en', tag: 'EU/NATO' }, page);
    expect(readServerList(documentWith(tag))).toEqual({
      key: ['articles', 'tag', 'EU/NATO', 'en'],
      data: { pages: [page], pageParams: [1] },
    });
    const world = listDataScript({ kind: 'category', lang: 'en', category: 'World' }, page);
    expect(readServerList(documentWith(world))?.key).toEqual([
      'articles',
      'category',
      'World',
      'en',
    ]);
  });

  it('ignores mismatched filters and an oversized page so the reader can refetch', () => {
    expect(
      readServerList(documentWith(listDataScript({ kind: 'home', lang: 'es' }, page))),
    ).toBeNull();
    const other = listDataScript({ kind: 'tag', lang: 'en', tag: 'Other' }, page);
    expect(readServerList(documentWith(other))).toBeNull();
    const oversized = { ...page, data: [{ ...ARTICLE, body: 'x'.repeat(512 * 1024) }] };
    expect(listDataScript({ kind: 'home', lang: 'en' }, oversized)).toBe('');
  });
});
