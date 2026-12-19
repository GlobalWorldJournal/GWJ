import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ArticleBody } from '../ArticleBody';
import { exploreTable } from '../../lib/dataTables';
import { markdownToHtml } from '../../worker/markdown';

const MARKDOWN = [
  '| Ciudad | Latitud | Longitud | Cambio | Unidades |',
  '| --- | ---: | ---: | ---: | ---: |',
  '| Madrid | 40,4 | -3,7 | −2,5 % | 21 |',
  '| Lima | -12,0 | -77 | 7,5 % | 10 |',
  '| Tokio | 35,7 | 139,7 | 0 % | 3 |',
].join('\n');

describe('GWJ Data progressive enhancement', () => {
  it('switches measurements, sorts around zero and leaves the source table in place', () => {
    render(
      <ArticleBody
        markdown={`Contexto.\n\n${MARKDOWN}\n\nMás contexto.`}
        dataStory
        language="es"
      />,
    );
    const table = screen.getByRole('table');
    const first = () => screen.getAllByRole('listitem')[0];
    expect(first()).toHaveTextContent('Madrid');
    expect(first()?.querySelector('[aria-hidden] > :last-child')).toHaveStyle({
      width: '25%',
      left: '0%',
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Ordenar' }), {
      target: { value: 'high' },
    });
    expect(first()).toHaveTextContent('Lima');
    expect(first()?.querySelector('[aria-hidden] > :last-child')).toHaveStyle({
      width: '75%',
      left: '25%',
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Indicador' }), {
      target: { value: '1' },
    });
    expect(first()).toHaveTextContent('Madrid');
    expect(first()).toHaveTextContent('21');
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Madrid');
    expect(within(table).getByText('−2,5 %')).toBeVisible();
    expect(within(table).getByText('Lima')).toBeVisible();
  });

  it('projects signed coordinates and selects the same place from a marker or menu', () => {
    render(<ArticleBody markdown={MARKDOWN} dataStory language="es" />);
    const location = screen.getByRole('combobox', { name: 'Lugar' });
    const lima = screen.getByRole('button', { name: 'Lima' });
    const marker = lima as HTMLButtonElement;
    expect(parseFloat(marker.style.left)).toBeCloseTo(28.61);
    expect(parseFloat(marker.style.top)).toBeCloseTo(56.67);
    fireEvent.click(lima);
    expect(lima).toHaveAttribute('aria-pressed', 'true');
    expect(location).toHaveDisplayValue('Lima');
    expect(screen.getByText('Cambio · 7,5 %')).toBeVisible();
    fireEvent.change(location, { target: { value: '2' } });
    expect(screen.getByRole('button', { name: 'Tokio' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Cambio · 0 %')).toBeVisible();
  });

  it('does not add controls to ordinary stories or ambiguous data', () => {
    const { rerender } = render(<ArticleBody markdown={MARKDOWN} language="es" />);
    expect(screen.queryByRole('figure')).toBeNull();
    rerender(<ArticleBody markdown={MARKDOWN.replace('−2,5 %', 'n.d.')} language="es" dataStory />);
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.getByRole('table')).toHaveTextContent('n.d.');
  });

  it.each([
    MARKDOWN.replace('−2,5 %', '-2.5 %'),
    MARKDOWN.replace('−2,5 %', '-2,5'),
    MARKDOWN.replace('−2,5 %', '1e9'),
    MARKDOWN.replace('40,4', '91'),
    MARKDOWN.replace('139,7', '-181'),
    MARKDOWN.replace('Lima', 'Madrid'),
    MARKDOWN.replace('Longitud', 'Otra variable'),
    MARKDOWN.replace('Cambio', 'Unidades'),
    MARKDOWN.replace('10 |', '10 | 55 |'),
    MARKDOWN.replace('Lima', '[Lima](https://example.org)'),
  ])('rejects unsafe or inconsistent chart input %#', (markdown) => {
    expect(exploreTable(markdown, 'es')).toBeNull();
  });

  it('supports map-only and chart-only tables, including all-zero data', () => {
    const { rerender } = render(
      <ArticleBody
        markdown={'|Ville|Latitude|Longitude|\n|---|---|---|\n|A|0|0|\n|B|-90|180|'}
        dataStory
        language="fr"
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Lieu' })).toBeVisible();
    expect(screen.queryByRole('list')).toBeNull();
    rerender(<ArticleBody markdown={'|Month|People|\n|---|---|\n|Jan|0|\n|Feb|0.0|'} dataStory />);
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getAllByRole('listitem')[0]?.querySelector('[aria-hidden] > :last-child'),
    ).toHaveStyle({ width: '0%' });
  });

  it('preserves the original rows with no script and escapes all cells', () => {
    const html = markdownToHtml(MARKDOWN.replace('Lima', '<script>alert(1)</script>'), true);
    expect(html).toContain('<th scope="col" class="p-2">Ciudad</th>');
    expect(html).toContain('−2,5 %');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(markdownToHtml(MARKDOWN)).not.toContain('<table');
  });
});
