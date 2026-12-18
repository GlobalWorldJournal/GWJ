import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../../App';
import { queryClient } from '../../lib/queryClient';

afterEach(() => {
  vi.unstubAllGlobals();
  queryClient.clear();
});

it('returns to the top when the reader follows the logo on the current front page', async () => {
  const scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  queryClient.setQueryData(['articles', 'home', 'en'], { data: [] });
  queryClient.setQueryData(['articles', 'popular', 'en', 6], { data: [] });
  queryClient.setQueryData(['newsletter', 'status'], { accepting: false });
  render(<App />);
  const masthead = within(await screen.findByRole('banner'));
  vi.stubGlobal('scrollY', 750);
  scrollTo.mockClear();
  fireEvent.click(masthead.getByRole('link', { name: 'The Global World Journal' }));
  await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 0));
});
