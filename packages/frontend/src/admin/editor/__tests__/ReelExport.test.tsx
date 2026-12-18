import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article } from '@gwj/shared-types';
import { getArticleCard } from '../../../lib/api';
import { ReelExport } from '../ReelExport';
import { REEL_MS } from '../reelVideo';

vi.mock('../../../lib/api', () => ({ getArticleCard: vi.fn() }));

const article = {
  id: 'b'.repeat(24),
  title: 'El puente abre al tráfico',
  language: 'es',
  slug: 'puente',
  category: 'World',
  status: 'published',
  body: 'El puente conecta dos localidades.',
  author: 'Redacción',
  featured: 1,
  tags: [],
  seo: {},
  publishedAt: '2026-12-18T01:00:00.000Z',
  createdAt: '2026-12-18T01:00:00.000Z',
  updatedAt: '2026-12-18T01:00:00.000Z',
} satisfies Article;

const cards = vi.mocked(getArticleCard);
const releaseCard = vi.fn();
const stopTrack = vi.fn();
const makeUrl = vi.fn(() => 'blob:private-reel');
const revokeUrl = vi.fn();
const drawImage = vi.fn();
const fillText = vi.fn();
const prepare = () => fireEvent.click(screen.getByRole('button', { name: 'Prepare Reel' }));
const canvas = HTMLCanvasElement.prototype;
const originalCapture = Object.getOwnPropertyDescriptor(canvas, 'captureStream');
let elapsed = 0;
let frame: FrameRequestCallback;
let resultType = 'video/mp4';

class Recorder {
  static isTypeSupported(type: string) {
    return type.startsWith('video/mp4;codecs=avc1');
  }
  state = 'inactive';
  onstop?: () => void;
  ondataavailable?: (event: { data: Blob }) => void;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['recording'], { type: resultType }) });
    this.onstop?.();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  cards.mockReset().mockResolvedValue(new Blob(['slide'], { type: 'image/jpeg' }));
  elapsed = 0;
  resultType = 'video/mp4';
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('createImageBitmap', async () => ({
    width: 1080,
    height: 1350,
    close: releaseCard,
  }));
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = makeUrl;
      static override revokeObjectURL = revokeUrl;
    },
  );
  Object.defineProperty(canvas, 'captureStream', {
    configurable: true,
    value: () => ({ getTracks: () => [{ stop: stopTrack }] }),
  });
  vi.spyOn(canvas, 'getContext').mockReturnValue({
    drawImage,
    fillText,
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalCapture) Object.defineProperty(canvas, 'captureStream', originalCapture);
  else Reflect.deleteProperty(canvas, 'captureStream');
});

async function tick(ms: number) {
  await act(async () => {
    elapsed = ms;
    frame(ms);
  });
}

describe('Reel export', () => {
  it('requires an AVC encoder and never sends a request on unsupported devices', () => {
    vi.spyOn(Recorder, 'isTypeSupported').mockReturnValue(false);
    render(<ReelExport token="test" article={article} />);
    expect(screen.getByRole('status')).toHaveTextContent('cannot record H.264 MP4');
    expect(cards).not.toHaveBeenCalled();
  });

  it('uses the saved revision, preserves 4:5 inside the video and releases the private preview', async () => {
    const { unmount } = render(<ReelExport token="test" article={article} />);
    expect(cards).not.toHaveBeenCalled();
    prepare();
    await screen.findByText(/Recording…/);
    expect(cards.mock.calls.map((args) => args[3])).toEqual(['slide-1', 'slide-2', 'slide-3']);
    for (const call of cards.mock.calls) {
      expect(call).toEqual([
        'test',
        article.id,
        expect.any(AbortSignal),
        expect.any(String),
        article.updatedAt,
      ]);
    }
    await tick(4800);
    await tick(REEL_MS / 2);
    expect(screen.getByRole('progressbar')).toHaveValue(50);
    await tick(REEL_MS);
    expect(new Set(drawImage.mock.calls.map(([card]) => card)).size).toBe(3);
    for (const [, x, y, width, height] of drawImage.mock.calls) {
      expect(width / height).toBe(4 / 5);
      expect(x + width).toBeLessThan(1080);
      expect(y + height).toBeLessThan(1920);
    }
    expect(fillText.mock.calls[0]?.[0]).toBe('18 de diciembre de 2026');
    expect(screen.getByLabelText(/Silent Reel preview/)).toHaveAttribute('controls');
    const download = screen.getByRole('link', { name: 'Download MP4' });
    expect(download).toHaveAttribute('href', 'blob:private-reel');
    expect(download).toHaveAttribute('download', 'gwj-puente-reel.mp4');
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(releaseCard).toHaveBeenCalledTimes(3);
    unmount();
    expect(revokeUrl).toHaveBeenCalledWith('blob:private-reel');
  });

  it('rejects a browser returning a WebM stream instead of MP4', async () => {
    resultType = 'video/webm';
    render(<ReelExport token="test" article={article} />);
    prepare();
    await screen.findByText(/Recording…/);
    await tick(REEL_MS);
    expect(screen.getByRole('alert')).toHaveTextContent('could not finish');
    expect(makeUrl).not.toHaveBeenCalled();
  });

  it('aborts all outstanding work when cancelled', async () => {
    render(<ReelExport token="test" article={article} />);
    prepare();
    await screen.findByText(/Recording…/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }));
    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1));
    expect(cards.mock.calls[0]?.[2]?.aborted).toBe(true);
    expect(releaseCard).toHaveBeenCalledTimes(3);
    expect(makeUrl).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Prepare Reel' })).toBeEnabled();
  });

  it('stops on a stale article and releases already decoded slides', async () => {
    cards
      .mockResolvedValueOnce(new Blob(['one']))
      .mockRejectedValueOnce(new Error('Article changed.'));
    render(<ReelExport token="test" article={article} />);
    prepare();
    expect(await screen.findByRole('alert')).toHaveTextContent('Article changed.');
    expect(cards).toHaveBeenCalledTimes(2);
    expect(releaseCard).toHaveBeenCalledTimes(1);
    expect(makeUrl).not.toHaveBeenCalled();
  });

  it('discards a partial recording if the browser hides the tab', async () => {
    render(<ReelExport token="test" article={article} />);
    prepare();
    await screen.findByText(/Recording…/);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Keep this tab visible');
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(releaseCard).toHaveBeenCalledTimes(3);
    expect(makeUrl).not.toHaveBeenCalled();
  });
});
