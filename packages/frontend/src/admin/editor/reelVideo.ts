import type { Article } from '@gwj/shared-types';
import { getArticleCard } from '../../lib/api';
import { formatDay } from '../../lib/format';

const WIDTH = 1080;
const HEIGHT = 1920;
const SLIDE_HEIGHT = 1350;
const FPS = 30;
const BITRATE = 6_000_000;
const ENCODER_GRACE_MS = 10_000;
const HEADLINE_MS = 5_000;
const CONTEXT_MS = 11_000;
const CLOSING_MS = 4_000;
const WIPE_MS = 460;
export const REEL_MS = HEADLINE_MS + CONTEXT_MS + CLOSING_MS;
const FORMATS = ['slide-1', 'slide-2', 'slide-3'] as const;

// Ask for AVC explicitly. Some browsers can record a WebM or a VP9 MP4 only.
const AVC_TYPES = ['video/mp4;codecs=avc1.42E028', 'video/mp4;codecs=avc1'];

export function reelEncoder(): string | undefined {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function' ||
    typeof createImageBitmap !== 'function'
  )
    return;
  return AVC_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

// The entire 4:5 image stays visible, inset from the right rail and bottom caption.
const LEFT = 48;
const TOP = 310;
const CARD_WIDTH = 944;
const CARD_HEIGHT = (CARD_WIDTH * SLIDE_HEIGHT) / WIDTH;
const RULE_TOP = TOP + CARD_HEIGHT + 24;
const ACCENT = '#e32c31';

function paintFrame(
  ctx: CanvasRenderingContext2D,
  cards: ImageBitmap[],
  dateline: string,
  ms: number,
) {
  ctx.fillStyle = '#0c0d0f';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const index = ms < HEADLINE_MS ? 0 : ms < HEADLINE_MS + CONTEXT_MS ? 1 : 2;
  const current = cards[index];
  if (!current) throw new Error('Missing Reel artwork.');
  ctx.drawImage(current, LEFT, TOP, CARD_WIDTH, CARD_HEIGHT);
  const next = cards[index + 1];
  const cut = index === 0 ? HEADLINE_MS : HEADLINE_MS + CONTEXT_MS;
  if (next && ms > cut - WIPE_MS) {
    // Reveal the next plate behind an eased vertical rule. Type never moves or stretches.
    const t = (ms - cut + WIPE_MS) / WIPE_MS;
    const reveal = Math.round(CARD_WIDTH * t * t * (3 - 2 * t));
    ctx.save();
    ctx.beginPath();
    ctx.rect(LEFT, TOP, reveal, CARD_HEIGHT);
    ctx.clip();
    ctx.drawImage(next, LEFT, TOP, CARD_WIDTH, CARD_HEIGHT);
    ctx.restore();
    ctx.fillStyle = ACCENT;
    ctx.fillRect(LEFT + reveal - 2, TOP, 4, CARD_HEIGHT);
  }
  if (dateline) {
    ctx.fillStyle = '#f5f5f5';
    ctx.font = '600 30px "Libre Franklin Variable", sans-serif';
    ctx.fillText(dateline, LEFT, TOP - 28, CARD_WIDTH);
  }
  ctx.fillStyle = '#404247';
  ctx.fillRect(LEFT, RULE_TOP, CARD_WIDTH, 6);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(LEFT, RULE_TOP, Math.round((CARD_WIDTH * ms) / REEL_MS), 6);
}

async function record(
  cards: ImageBitmap[],
  dateline: string,
  mimeType: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('This browser cannot draw the Reel.');
  const draw = (ms: number) => paintFrame(ctx, cards, dateline, ms);
  draw(0);
  const stream = canvas.captureStream(FPS);
  let frame = 0;
  let recorder: MediaRecorder | undefined;
  const controller = new AbortController();
  let watchdog = 0;
  try {
    const encoder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITRATE });
    recorder = encoder;
    const chunks: Blob[] = [];
    return await new Promise<Blob>((resolve, reject) => {
      const listeners = { signal: controller.signal };
      const fail = () =>
        reject(new Error('This device could not finish the MP4. Try another browser.'));
      const checkTab = () => {
        if (document.hidden)
          reject(new Error('Keep this tab visible throughout the export and try again.'));
      };
      document.addEventListener('visibilitychange', checkTab, listeners);
      signal.addEventListener('abort', () => reject(signal.reason), listeners);
      if (document.hidden) return checkTab();
      signal.throwIfAborted();
      let complete = false;
      encoder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      encoder.onerror = fail;
      encoder.onstop = () => {
        if (
          !complete ||
          !chunks.length ||
          chunks.some((c) => c.type && !c.type.startsWith('video/mp4'))
        ) {
          fail();
          return;
        }
        resolve(new Blob(chunks, { type: 'video/mp4' }));
      };
      watchdog = window.setTimeout(fail, REEL_MS + ENCODER_GRACE_MS);
      encoder.start();
      const start = performance.now();
      let percent = -1;
      let lastFrame = -1;
      const tick = () => {
        try {
          const elapsed = Math.min(performance.now() - start, REEL_MS);
          // High-refresh displays should not redraw the entire canvas between captured frames.
          const frameIndex = Math.floor((elapsed * FPS) / 1000);
          if (frameIndex === lastFrame) {
            frame = requestAnimationFrame(tick);
            return;
          }
          lastFrame = frameIndex;
          draw(elapsed);
          const progress = Math.floor((elapsed * 100) / REEL_MS);
          if (progress !== percent) onProgress(progress);
          percent = progress;
          if (elapsed >= REEL_MS) {
            complete = true;
            encoder.stop();
          } else {
            frame = requestAnimationFrame(tick);
          }
        } catch {
          fail();
        }
      };
      tick();
    });
  } finally {
    controller.abort();
    clearTimeout(watchdog);
    cancelAnimationFrame(frame);
    for (const track of stream.getTracks()) track.stop();
    if (recorder?.state === 'recording') recorder.stop();
  }
}

/** Only the three authenticated JPEG previews travel over the network. */
export async function makeReel(
  token: string,
  article: Article,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<Blob> {
  const mimeType = reelEncoder();
  if (!mimeType) throw new Error('This browser does not support H.264 recording.');
  const cards: ImageBitmap[] = [];
  try {
    // Bound peak image processing on the server and release partially decoded sets on failure.
    for (const format of FORMATS) {
      signal.throwIfAborted();
      const blob = await getArticleCard(token, article.id, signal, format, article.updatedAt);
      signal.throwIfAborted();
      const card = await createImageBitmap(blob);
      cards.push(card);
      if (card.width !== WIDTH || card.height !== SLIDE_HEIGHT) {
        throw new Error('Unexpected slide dimensions. Check the carousel before exporting.');
      }
    }
    signal.throwIfAborted();
    const dateline = article.publishedAt
      ? formatDay(article.publishedAt.slice(0, 10), article.language)
      : '';
    return await record(cards, dateline, mimeType, signal, onProgress);
  } finally {
    for (const card of cards) card.close();
  }
}
