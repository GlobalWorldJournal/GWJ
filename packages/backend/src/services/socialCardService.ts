/** Private article previews and published cards share the same 4:5 layout. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/** This package's own `assets/` directory (`packages/backend/assets/`). */
const ASSETS_DIR = fileURLToPath(new URL('../../assets', import.meta.url));

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export const SIDE_MARGIN = 68;
const BOTTOM_MARGIN = 102;
const CONTENT_WIDTH = CARD_WIDTH - SIDE_MARGIN * 2;
const MARK_WIDTH = 116;
const MAX_TEXT_HEIGHT = 450;

let fontsRegisteredPath: string | null = null;

/**
 * Point fontconfig at a private config (own cache dir, own `<dir>` pointing
 * at this package's bundled fonts) so SVG text rendering resolves
 * "Playfair Display"/"Libre Franklin" by name without any system-wide font
 * installation. Idempotent and safe to call on every `generateInstagramCard`
 * — fontconfig only actually reads `FONTCONFIG_FILE` on its own first use
 * within the process, so this just needs to run before that, not repeatedly.
 */
function ensureFontsRegistered(): void {
  if (fontsRegisteredPath) return;
  const fontsDir = join(ASSETS_DIR, 'fonts');
  const confDir = join(tmpdir(), `gwj-fontconfig-${randomBytes(6).toString('hex')}`);
  const cacheDir = join(confDir, 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const confPath = join(confDir, 'fonts.conf');
  writeFileSync(
    confPath,
    `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <dir>${fontsDir}</dir>\n  <cachedir>${cacheDir}</cachedir>\n</fontconfig>\n`,
  );
  process.env.FONTCONFIG_FILE = confPath;
  fontsRegisteredPath = confPath;
}

/** Escape text for safe embedding inside SVG/XML element content. */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Pango shapes the actual typeface before compositing. Measuring the resulting
 * pixels keeps wide glyphs, accents and unbroken names inside the same margins.
 */
function renderText(text: string, size: number, width = CONTENT_WIDTH) {
  return sharp({
    text: {
      text: `<span foreground="#ffffff">${escapeXml(text)}</span>`,
      font: `Playfair Display Bold ${size}`,
      fontfile: join(ASSETS_DIR, 'fonts', 'PlayfairDisplay.ttf'),
      width,
      spacing: -Math.round(size * 0.18),
      wrap: 'word-char',
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** Use the same bundled typography and escaping for category labels and directions. */
export function renderCardLabel(text: string, size: number) {
  ensureFontsRegistered();
  return sharp({
    text: {
      text: `<span foreground="#ffffff">${escapeXml(text)}</span>`,
      font: `Libre Franklin SemiBold ${size}`,
      fontfile: join(ASSETS_DIR, 'fonts', 'LibreFranklin.ttf'),
      width: CONTENT_WIDTH,
      wrap: 'word-char',
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

export async function layoutHeadline(title: string, maxHeight = MAX_TEXT_HEIGHT) {
  ensureFontsRegistered();
  const normalized = title.replace(/[\p{Cc}\s]+/gu, ' ').trim();
  const characters = Array.from(normalized);
  if (!characters.length) throw new Error('Missing social card headline');
  // Bound the amount of text sent to Pango, even for malformed imports.
  const excerpt = (length: number) => {
    const prefix = characters.slice(0, length).join('').trimEnd();
    if (length >= characters.length) return prefix;
    return `${prefix.replace(/\s+\S*$/, '') || prefix}…`;
  };
  const text = excerpt(360);
  for (const size of [84, 76, 68, 60, 54, 48, 44]) {
    const layer = await renderText(text, size);
    if (layer.info.height > maxHeight || layer.info.width > CONTENT_WIDTH) continue;
    // Balance short final lines without reducing the type size or adding a line.
    if (layer.info.height <= size * 1.5) return layer;
    let best = layer;
    let min = Math.round(CONTENT_WIDTH * 0.64);
    let max = CONTENT_WIDTH;
    const heightLimit = Math.min(maxHeight, layer.info.height + size * 0.25);
    while (max - min > 32) {
      const width = Math.round((min + max) / 2);
      const candidate = await renderText(text, size, width);
      if (candidate.info.height <= heightLimit && candidate.info.width <= CONTENT_WIDTH) {
        best = candidate;
        max = width;
      } else {
        min = width;
      }
    }
    return best;
  }
  for (const length of [210, 165, 120, 80, 48]) {
    const layer = await renderText(excerpt(length), 44);
    if (layer.info.height <= maxHeight && layer.info.width <= CONTENT_WIDTH) return layer;
  }
  throw new Error('Unable to fit headline on social card');
}

let mark: Promise<Buffer> | undefined;

export function brandMark() {
  mark ??= sharp(readFileSync(join(ASSETS_DIR, 'brand', 'logo-mark.svg')), { density: 144 })
    .resize(MARK_WIDTH)
    .png()
    .toBuffer();
  return mark;
}

/** Leave the main subject unobscured, with extra contrast under the type. */
function scrim(textTop: number) {
  const start = textTop - 440;
  const height = CARD_HEIGHT - start;
  return Buffer.from(`<svg width="${CARD_WIDTH}" height="${CARD_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="mark" cx="0" cy="0" r="1">
        <stop stop-opacity=".8"/>
        <stop offset=".4" stop-opacity=".55"/>
        <stop offset="1" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="text" x1="0" y1="0" x2="0" y2="1">
        <stop stop-opacity="0"/>
        <stop offset="${155 / height}" stop-opacity=".09"/>
        <stop offset="${440 / height}" stop-opacity=".56"/>
        <stop offset="1" stop-opacity=".9"/>
      </linearGradient>
    </defs>
    <rect width="620" height="535" fill="url(#mark)"/>
    <rect y="${start}" width="${CARD_WIDTH}" height="${height}" fill="url(#text)"/>
  </svg>`);
}

export interface SocialCardOptions {
  /** The hero photo's bytes, any format sharp can decode. */
  photo: Buffer;
  /** The headline to overlay, already in the article's own language. */
  headline: string;
}

/**
 * Composite a branded Instagram headline card: the hero photo cover-cropped
 * to {@link CARD_WIDTH}x{@link CARD_HEIGHT}, a bottom scrim, the GWJ brand
 * lockup, and the wrapped headline. Returns JPEG bytes — Instagram's Content
 * Publishing API requires JPEG, unlike the WebP the rest of the site stores.
 */
export async function generateInstagramCard(options: SocialCardOptions): Promise<Buffer> {
  const [title, logo] = await Promise.all([layoutHeadline(options.headline), brandMark()]);
  const top = CARD_HEIGHT - BOTTOM_MARGIN - title.info.height;
  return sharp(options.photo, { limitInputPixels: 32_000_000 })
    .rotate()
    .resize({
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      fit: 'cover',
      position: sharp.strategy.attention,
    })
    .composite([
      { input: scrim(top), top: 0, left: 0 },
      { input: logo, top: SIDE_MARGIN, left: SIDE_MARGIN },
      { input: title.data, top, left: SIDE_MARGIN },
    ])
    .jpeg({ quality: 91 })
    .toBuffer();
}
