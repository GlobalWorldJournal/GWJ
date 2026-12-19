import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  ENDED_LIVE,
  isCurrentLive,
  productIssue,
  liveHeading,
  productOutline,
  type Article,
} from '@gwj/shared-types';
import { EditorialStory } from '../../components/EditorialStory';
import { ProductEditor } from '../../admin/editor/ProductEditor';
import { renderPage } from '../advertise/__tests__/testing';
import { StoryChanges } from '../../components/StoryChanges';
import { Corrections } from '../static/Corrections';

const now = new Date('2026-12-19T11:00:00Z');
const first = '## 2026-12-19 10:00 UTC — Abre la sesión\n\nLos diputados entran al hemiciclo.';
const second = `## ${liveHeading(now, 'Se inicia la votación')}\n\nEl pleno vota.`;
const article: Article = {
  id: 'a',
  slug: 'el-pleno',
  language: 'es',
  status: 'published',
  category: 'Politics',
  author: 'Redacción',
  kicker: 'GWJ Live',
  title: 'El pleno',
  featured: 1,
  tags: [],
  seo: {},
  body: `${second}\n\n${first}`,
  createdAt: now.toISOString(),
  publishedAt: now.toISOString(),
  updatedAt: now.toISOString(),
};

describe('GWJ editorial products', () => {
  it('reverses the timeline without removing the dates or text', () => {
    render(<EditorialStory article={article} />);
    expect(screen.getAllByRole('heading')[0]?.textContent).toBe('Se inicia la votación');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'oldest' } });
    expect(screen.getAllByRole('heading')[0]?.textContent).toBe('Abre la sesión');
    expect(screen.getByText('El pleno vota.')).toBeTruthy();
    expect(screen.getAllByRole('time')).toHaveLength(2);
  });
  it('only refreshes active coverage, rejects malformed, future and out-of-order timestamps', () => {
    expect(isCurrentLive(article, now.getTime())).toBe(true);
    expect(isCurrentLive({ ...article, kicker: ENDED_LIVE }, now.getTime())).toBe(false);
    expect(isCurrentLive(article, now.getTime() + 6 * 3_600_000)).toBe(false);
    expect(productIssue('GWJ Live', article.body, 'es', now.getTime())).toBeUndefined();
    for (const body of [
      `${first}\n\n${second}`,
      second.replace('11:00', '11:03'),
      first.replace('12-19', '02-30'),
    ]) {
      expect(productIssue('GWJ Live', body, 'es', now.getTime())).toBeTruthy();
    }
  });
  it('keeps a verified input separate until insertion and never overwrites copy', () => {
    const change = vi.fn();
    render(<ProductEditor body={first} language="es" kicker="GWJ Live" change={change} />);
    fireEvent.change(screen.getByLabelText('Update headline'), { target: { value: 'Más datos' } });
    fireEvent.change(screen.getByLabelText('Update copy'), {
      target: { value: 'La sesión se suspende.' },
    });
    const insert = screen.getByText('Insert at top');
    fireEvent.click(insert);
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(insert);
    expect(change).toHaveBeenCalledWith(
      'GWJ Live',
      expect.stringContaining(`UTC — Más datos\n\nLa sesión se suspende.\n\n${first}`),
    );
  });
  it('requires a linked document in evidence and leaves other formats intact', () => {
    for (const lang of ['es', 'en', 'fr'] as const) {
      const outline = productOutline('GWJ Fact Check', lang);
      const text = outline.map((title) => `## ${title}\n\nEvidence.`).join('\n\n');
      expect(productIssue('GWJ Fact Check', text, lang)).toMatch(/document/);
      expect(
        productIssue(
          'GWJ Fact Check',
          text.replaceAll('Evidence.', '[Record](https://example.test/a)'),
          lang,
        ),
      ).toBeUndefined();
      expect(productIssue('GWJ Explains', text, lang)).toBeTruthy();
      expect(productIssue('World', text, lang)).toBeUndefined();
    }
  });
  it('only requests public edit summaries on demand', async () => {
    const mock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ data: [{ at: now.toISOString(), fields: ['headline', 'photo'] }] }),
      );
    vi.stubGlobal('fetch', mock);
    try {
      renderPage(
        <StoryChanges
          article={{ ...article, updatedAt: new Date(now.getTime() + 60_000).toISOString() }}
        />,
        'es',
        '/es/article/el-pleno',
      );
      expect(mock).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Cambios recientes'));
      expect(await screen.findByText(/Titular o resumen, Foto o pie de foto/)).toBeTruthy();
      expect(String(mock.mock.calls[0]?.[0])).toContain('/api/articles/el-pleno/changes');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('renders the correction register in the selected edition with a link to the dated note', async () => {
    const mock = vi.fn().mockResolvedValue(
      Response.json({
        data: [
          {
            slug: 'el-pleno',
            title: 'El pleno',
            at: now.toISOString(),
            text: 'Se ha corregido la fecha.',
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', mock);
    try {
      renderPage(<Corrections />, 'es', '/es/corrections');
      expect(await screen.findByText('Se ha corregido la fecha.')).toBeTruthy();
      expect(screen.getByText('El pleno').getAttribute('href')).toBe(
        '/es/article/el-pleno#corrections-heading',
      );
      expect(String(mock.mock.calls[0]?.[0])).toContain('/api/corrections?language=es');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
