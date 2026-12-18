import type { Article, Category, Language } from '@gwj/shared-types';
import sharp, { type OverlayOptions } from 'sharp';
import { UnprocessableEntityError } from '../errors';
import { loadArticleArtwork, MAX_INPUT_PIXELS } from './articleCardService';
import type { RemoteImageOptions } from './remoteImageService';
import {
  brandMark,
  CARD_HEIGHT,
  CARD_WIDTH,
  layoutHeadline,
  renderCardLabel,
  SIDE_MARGIN,
} from './socialCardService';

export const STORY_HEIGHT = 1920;
// Keep all Story copy clear of Instagram's account header and reply controls.
const STORY_TOP = 272;
const STORY_BOTTOM = 370;
const STORY_HEADLINE_HEIGHT = 506;
const CONTEXT_PHOTO_HEIGHT = 544;
const CONTEXT_TEXT_HEIGHT = 580;
const MAX_CONTEXT_LENGTH = 360;
const WIDTH = CARD_WIDTH - 2 * SIDE_MARGIN;

type StoryArticle = Pick<Article, 'title' | 'language' | 'category' | 'heroImage'>;
type CarouselArticle = StoryArticle & Pick<Article, 'deck' | 'body'>;
export type CarouselSlide = 1 | 2 | 3;

const sections: Record<Exclude<Language, 'en'>, Record<Category, string>> = {
  es: {
    World: 'Mundo',
    Business: 'Negocios',
    Markets: 'Mercados',
    Tech: 'Tecnología',
    Politics: 'Política',
    Opinion: 'Opinión',
    Arts: 'Cultura',
  },
  fr: {
    World: 'Monde',
    Business: 'Affaires',
    Markets: 'Marchés',
    Tech: 'Tech',
    Politics: 'Politique',
    Opinion: 'Opinion',
    Arts: 'Arts',
  },
};

const copy = {
  en: { context: 'In context', read: 'Read the full story at the link in our bio.' },
  es: { context: 'En contexto', read: 'Lee la noticia completa en el enlace de la bio.' },
  fr: { context: 'En contexte', read: 'Retrouvez l’article complet via le lien en bio.' },
} as const satisfies Record<Language, { context: string; read: string }>;

function section({ language, category }: StoryArticle): string {
  return language === 'en' ? category : sections[language][category];
}

function photoCrop(photo: Buffer, height: number) {
  return sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: CARD_WIDTH, height, fit: 'cover', position: sharp.strategy.attention })
    .flatten({ background: '#121212' });
}

/** The top fade covers the monogram and the optional slide count on a bright photo. */
async function header(slide?: CarouselSlide): Promise<OverlayOptions[]> {
  const top = slide ? SIDE_MARGIN : STORY_TOP;
  const height = top + 278;
  const shade =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${height}">
    <defs><linearGradient id="header" x2="0" y2="1">
      <stop stop-opacity=".65"/><stop offset="${(top + 74) / height}" stop-opacity=".48"/>
      <stop offset="1" stop-opacity="0"/>
    </linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#header)"/>
  </svg>`);
  const layers: OverlayOptions[] = [
    { input: shade, top: 0, left: 0 },
    { input: await brandMark(), top, left: SIDE_MARGIN },
  ];
  if (slide) {
    const count = await renderCardLabel(`${slide}  /  3`, 32);
    layers.push({
      input: count.data,
      top: top + 16,
      left: CARD_WIDTH - SIDE_MARGIN - count.info.width,
    });
  }
  return layers;
}

async function eyebrow(label: string, top: number): Promise<OverlayOptions[]> {
  const line = await renderCardLabel(label.toUpperCase(), 32);
  return [
    {
      input: { create: { width: 62, height: 8, channels: 3, background: '#e32c31' } },
      top: top + Math.round((line.info.height - 8) / 2),
      left: SIDE_MARGIN,
    },
    { input: line.data, top, left: SIDE_MARGIN + 86 },
  ];
}

async function cover(
  photo: Buffer,
  title: string,
  article: StoryArticle,
  slide?: 1 | 3,
): Promise<Buffer> {
  const height = slide ? CARD_HEIGHT : STORY_HEIGHT;
  const [headline, headerLayers, direction] = await Promise.all([
    layoutHeadline(title, slide ? undefined : STORY_HEADLINE_HEIGHT),
    header(slide),
    slide ? undefined : renderCardLabel(copy[article.language].read, 36),
  ]);
  const directionTop = height - STORY_BOTTOM - (direction?.info.height ?? 0);
  const titleBottom = direction ? directionTop - 60 : height - 102;
  const titleTop = titleBottom - headline.info.height;
  const sectionTop = titleTop - 70;
  const fade = 405;
  const start = sectionTop - fade;
  const depth = height - start;
  const shade =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${depth}">
    <defs><linearGradient id="bottom" x2="0" y2="1">
      <stop stop-opacity="0"/><stop offset="${fade / depth}" stop-opacity=".67"/>
      <stop offset="1" stop-opacity=".95"/>
    </linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#bottom)"/>
  </svg>`);
  const layers: OverlayOptions[] = [
    ...headerLayers,
    { input: shade, top: start, left: 0 },
    ...(await eyebrow(slide === 3 ? 'The Global World Journal' : section(article), sectionTop)),
    { input: headline.data, top: titleTop, left: SIDE_MARGIN },
  ];
  if (direction) {
    layers.push({ input: direction.data, top: directionTop, left: SIDE_MARGIN });
  }
  const source = await sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  const canvas = photoCrop(photo, height);
  // A vertical centre crop can remove most of a landscape scene, including the
  // subject of the story. Keep the photograph intact and extend its colours.
  if (source.autoOrient.width > source.autoOrient.height) {
    const markBottom = (slide ? SIDE_MARGIN : STORY_TOP) + 76;
    const frame = await sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: CARD_WIDTH, height: sectionTop - markBottom - 50, fit: 'inside' })
      .flatten({ background: '#121212' })
      .png()
      .toBuffer({ resolveWithObject: true });
    canvas.blur(36).modulate({ brightness: 0.48 });
    // The actual image is separate from the fades protecting the foreground text.
    layers.push({
      input: frame.data,
      top: Math.round((markBottom + sectionTop - frame.info.height) / 2),
      left: Math.round((CARD_WIDTH - frame.info.width) / 2),
    });
  }
  return canvas.composite(layers).jpeg({ quality: 91 }).toBuffer();
}

/** No simulated link sticker. The profile opens the delivered articles in this edition. */
export async function renderArticleStory(
  article: StoryArticle,
  cdnBaseUrl: string,
  options: RemoteImageOptions = {},
): Promise<Buffer> {
  const { photo, headline } = await loadArticleArtwork(article, cdnBaseUrl, options);
  return cover(photo, headline, article);
}

function clean(text: string): string {
  return text
    .normalize()
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
}

function comparable(text: string): string {
  return clean(text)
    .toLowerCase()
    .replace(/[.!?…]+$/u, '');
}

/** Use only a complete deck or lead. Review long or non-prose text in the editor. */
function contextText(article: CarouselArticle): string {
  const lead = article.body
    .split(/\r?\n[ \t]*\r?\n/u, 6)
    .map((p) => p.trim())
    .find((p) => p && !/^(?:#|!\[|>|[-*+] |\d+\. |\||```)/u.test(p));
  for (const candidate of [article.deck, lead]) {
    if (!candidate || candidate.length > MAX_CONTEXT_LENGTH * 2) continue;
    const text = clean(candidate.replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1').replace(/\*\*/g, ''));
    if (
      text &&
      text.length <= MAX_CONTEXT_LENGTH &&
      !candidate.includes('![') &&
      !/https?:\/\/|\]\(/iu.test(text) &&
      comparable(text) !== comparable(article.title)
    )
      return text;
  }
  throw new UnprocessableEntityError('Add a short, distinct deck for the carousel context slide.');
}

async function contextSlide(photo: Buffer, article: CarouselArticle): Promise<Buffer> {
  const text = contextText(article);
  for (const size of [62, 55, 49, 44, 39]) {
    const lines = await renderCardLabel(text, size);
    if (lines.info.width > WIDTH || lines.info.height > CONTEXT_TEXT_HEIGHT) continue;
    const top =
      CONTEXT_PHOTO_HEIGHT +
      Math.round((CARD_HEIGHT - CONTEXT_PHOTO_HEIGHT - lines.info.height - 72) / 2);
    const photoLayer = await photoCrop(photo, CONTEXT_PHOTO_HEIGHT).png().toBuffer();
    return sharp({
      create: { width: CARD_WIDTH, height: CARD_HEIGHT, channels: 3, background: '#101113' },
    })
      .composite([
        { input: photoLayer, top: 0, left: 0 },
        ...(await header(2)),
        ...(await eyebrow(copy[article.language].context, top)),
        { input: lines.data, top: top + 72, left: SIDE_MARGIN },
      ])
      .jpeg({ quality: 91 })
      .toBuffer();
  }
  throw new UnprocessableEntityError('Shorten the deck to fit the carousel context slide.');
}

/** Individual private downloads. Rendering a slide does not enqueue an Instagram post. */
export async function renderArticleCarouselSlide(
  article: CarouselArticle,
  cdnBaseUrl: string,
  slide: CarouselSlide,
  options: RemoteImageOptions = {},
): Promise<Buffer> {
  if (slide !== 1 && slide !== 2 && slide !== 3)
    throw new UnprocessableEntityError('Unknown carousel slide.');
  const { photo, headline } = await loadArticleArtwork(article, cdnBaseUrl, options);
  if (slide === 2) return contextSlide(photo, article);
  return cover(photo, slide === 1 ? headline : copy[article.language].read, article, slide);
}
