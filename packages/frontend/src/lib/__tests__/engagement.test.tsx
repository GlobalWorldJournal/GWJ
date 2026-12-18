import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Link, Route, Routes, useParams } from 'react-router-dom';
import { useArticleEngagement, incomingSource } from '../engagement';

const post = vi.fn<typeof fetch>();

function Reader() {
  const { id } = useParams();
  const { bodyRef, onRequested } = useArticleEngagement(id);
  return (
    <div ref={bodyRef}>
      <button type="button" onClick={onRequested}>
        Requested
      </button>
      <Link to="/second">Continue</Link>
      <Link to="/first">Return</Link>
    </div>
  );
}

function view(path: string, fromInstagram = false) {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={[{ pathname: path, state: { fromInstagram } }]}>
        <Routes>
          <Route path="/:id" element={<Reader />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
}

function sent(id: string) {
  return post.mock.calls
    .filter(([url]) => String(url).endsWith(`/api/articles/${id}/engagement`))
    .map(([, init]) => JSON.parse(String(init?.body)));
}

describe('traffic attribution', () => {
  it('recognizes tagged articles, profile pages and search referrers without trusting lookalikes', () => {
    expect(incomingSource('?utm_source=threads&utm_campaign=x', 'https://www.google.com/')).toBe(
      'threads',
    );
    expect(incomingSource('?utm_source=telegram', '')).toBe('telegram');
    expect(incomingSource('?utm_source=newsletter', '')).toBe('newsletter');
    expect(incomingSource('', 'https://l.instagram.com/')).toBe('instagram');
    expect(incomingSource('', `${location.origin}/es/instagram`)).toBe('instagram');
    expect(incomingSource('', 'https://www.google.co.uk/search?q=test')).toBe('search');
    expect(incomingSource('', 'https://www.google.es/')).toBe('search');
    expect(incomingSource('', 'https://news.google.com/')).toBe('search');
    expect(incomingSource('?utm_source=anything', 'https://google.com.evil.test/')).toBe('other');
    expect(incomingSource('', 'https://notinstagram.com/')).toBe('other');
    expect(incomingSource('', 'not a URL')).toBe('other');
  });
});

describe('per-article engagement', () => {
  beforeEach(() => {
    post.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', post);
    vi.stubGlobal('innerHeight', 800);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 150, 400, 1000),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('waits for a visible tab, pauses on blur or hide and counts once after 30 focused seconds', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const focus = vi.spyOn(document, 'hasFocus');
    view('/focus');
    vi.advanceTimersByTime(35_000);
    expect(sent('focus')).toEqual([]);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    vi.advanceTimersByTime(10_000);
    focus.mockReturnValue(false);
    fireEvent(window, new Event('blur'));
    vi.advanceTimersByTime(60_000);
    focus.mockReturnValue(true);
    fireEvent(window, new Event('focus'));
    vi.advanceTimersByTime(10_000);
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    vi.advanceTimersByTime(60_000);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    vi.advanceTimersByTime(9_999);
    expect(sent('focus')).toEqual([{ event: 'open', source: 'other' }]);
    vi.advanceTimersByTime(1);
    fireEvent.scroll(window);
    fireEvent(window, new Event('focus'));
    vi.advanceTimersByTime(60_000);
    expect(sent('focus')).toEqual([
      { event: 'open', source: 'other' },
      { event: 'read', source: 'other' },
    ]);
  });

  it('excludes time outside the prose and waits for the halfway point of the article body', () => {
    const position = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    position.mockReturnValue(new DOMRect(0, 900, 400, 1800));
    view('/depth');
    vi.advanceTimersByTime(40_000);
    position.mockReturnValue(new DOMRect(0, 0, 400, 1800));
    fireEvent.scroll(window);
    vi.advanceTimersByTime(40_000);
    expect(sent('depth')).toHaveLength(1);
    position.mockReturnValue(new DOMRect(0, -100, 400, 1800));
    fireEvent.scroll(window);
    expect(sent('depth').at(-1)).toMatchObject({ event: 'read' });
  });

  it('retains the source on a new story without counting return navigation or leaking details', () => {
    view('/first', true);
    fireEvent.click(screen.getByRole('button', { name: 'Requested' }));
    fireEvent.click(screen.getByRole('button', { name: 'Requested' }));
    fireEvent.click(screen.getByRole('link', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('link', { name: 'Return' }));
    expect(sent('first')).toEqual([
      { event: 'open', source: 'instagram' },
      { event: 'signup', source: 'instagram' },
      { event: 'next', source: 'instagram' },
    ]);
    expect(sent('second')).toEqual([{ event: 'open', source: 'instagram' }]);
    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/articles\/first\/engagement$/),
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        referrerPolicy: 'origin',
        credentials: 'omit',
      }),
    );
  });

  it('honors the reader’s privacy preference', () => {
    vi.stubGlobal('navigator', { doNotTrack: '1' });
    view('/no-data');
    vi.advanceTimersByTime(30_000);
    fireEvent.click(screen.getByRole('button', { name: 'Requested' }));
    expect(post).not.toHaveBeenCalled();
  });

  it('cancels active timers when navigating away and survives failed delivery', () => {
    post.mockRejectedValue(new Error('offline'));
    const { unmount } = view('/abandoned', true);
    vi.advanceTimersByTime(15_000);
    unmount();
    vi.advanceTimersByTime(31_000);
    expect(sent('abandoned')).toEqual([{ event: 'open', source: 'instagram' }]);
  });
});
