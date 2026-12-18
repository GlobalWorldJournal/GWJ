import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReaderEngagement } from '../ReaderEngagement';

const sample = [
  { date: '2026-12-17', language: 'en', source: 'threads', event: 'open', count: 6 },
  { date: '2026-12-18', language: 'en', source: 'threads', event: 'open', count: 8 },
  { date: '2026-12-18', language: 'en', source: 'threads', event: 'read', count: 3 },
  { date: '2026-12-18', language: 'es', source: 'instagram', event: 'open', count: 10 },
  { date: '2026-12-18', language: 'es', source: 'instagram', event: 'read', count: 7 },
  { date: '2026-12-18', language: 'es', source: 'instagram', event: 'next', count: 4 },
  { date: '2026-12-18', language: 'es', source: 'instagram', event: 'signup', count: 1 },
];

function report() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReaderEngagement token="admin-test" />
    </QueryClientProvider>,
  );
  return screen.getByRole('button', { name: 'Reader engagement' });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Reader engagement', () => {
  it('fetches on demand, ranks origins by active reads, and aggregates by edition and days', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: sample }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    const toggle = report();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    const table = await screen.findByRole('table');
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/api\/admin\/engagement\?days=7$/),
      expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer admin-test' } }),
    );
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Instagram', 'Threads', 'Total']);
    expect(
      within(screen.getByRole('row', { name: /Total/ }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['24', '10', '4', '1']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Report edition' }), {
      target: { value: 'es' },
    });
    expect(screen.queryByText('Threads')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'Reporting period' }), {
      target: { value: '28' },
    });
    expect(await screen.findByText(/No activity/)).toHaveAttribute('role', 'status');
    expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/days=28$/), expect.anything());
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('compares daily results by source and edition using the same snapshot', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: sample }));
    vi.stubGlobal('fetch', fetch);
    fireEvent.click(report());
    await screen.findByRole('table');
    const group = screen.getByLabelText('Activity breakdown');
    fireEvent.change(group, { target: { value: 'days' } });
    expect(screen.getAllByRole('rowheader').map((el) => el.textContent)).toEqual([
      '2026-12-18',
      '2026-12-17',
      'Total',
    ]);
    const latest = () =>
      within(screen.getByRole('row', { name: /2026-12-18/ }))
        .getAllByRole('cell')
        .map((el) => el.textContent);
    expect(latest()).toEqual(['18', '10', '4', '1']);
    fireEvent.change(group, { target: { value: 'threads' } });
    expect(latest()).toEqual(['8', '3', '0', '0']);
    fireEvent.change(screen.getByLabelText('Report edition'), { target: { value: 'es' } });
    expect(screen.getByRole('status')).toHaveTextContent(/No activity/);
    fireEvent.change(group, { target: { value: 'instagram' } });
    expect(latest()).toEqual(['10', '7', '4', '1']);
    expect(screen.queryByText('2026-12-17')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not turn malformed data into a reading total and allows retry', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [{ ...sample[0], count: -1 }] }))
      .mockResolvedValueOnce(Response.json({ data: sample }));
    vi.stubGlobal('fetch', fetch);
    fireEvent.click(report());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh report' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });
});
