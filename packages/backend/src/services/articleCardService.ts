import type { Article } from '@gwj/shared-types';
import {
  IMAGE_FORMAT_MIME,
  MAX_IMAGE_BYTES,
  MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH,
} from '@gwj/shared-types/image-validation';
import sharp from 'sharp';
import { BadGatewayError, UnprocessableEntityError } from '../errors';
import { guardedGet, readBodyCapped, RemoteBodyTooLargeError } from '../net/guardedFetch';
import type { RemoteImageOptions } from './remoteImageService';
import { generateInstagramCard, type SocialCardOptions } from './socialCardService';

export const MAX_INPUT_PIXELS = 32_000_000;
const MAX_HEADLINE_LENGTH = 1024;
const PHOTO_TIMEOUT_MS = 15_000;
const ACCEPTED_TYPES: readonly string[] = Object.values(IMAGE_FORMAT_MIME);

const HERO_PREFIX = 'articles/';
// Both the task role and CloudFront's private-bucket policy cover articles/*.
// Keep derivatives in a subfolder so they can never be ingested as flat hero keys.
export const SOCIAL_CARD_PREFIX = 'articles/social-cards/';

/** A broken or untrusted photo must not be used as a fallback when rendering fails. */
export class InvalidPhotoError extends UnprocessableEntityError {}
export class MissingPhotoError extends BadGatewayError {}

/** Only the flat article and social card keys produced by uploadService on the configured CDN. */
function cdnAssetUrl(
  source: string,
  cdnBaseUrl: string,
  folder: typeof HERO_PREFIX | typeof SOCIAL_CARD_PREFIX,
): string {
  const invalid = new InvalidPhotoError(
    folder === HERO_PREFIX
      ? 'Upload the hero image to the journal before previewing.'
      : 'Invalid public card URL.',
  );
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw invalid;
  }
  const cdn = new URL(cdnBaseUrl);
  const prefix = `${cdn.pathname.replace(/\/+$/, '')}/${folder}`;
  if (
    url.protocol !== 'https:' ||
    url.origin !== cdn.origin ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith(prefix) ||
    (folder === SOCIAL_CARD_PREFIX && !url.pathname.endsWith('.jpg')) ||
    !/^[\w-][\w.-]*$/.test(url.pathname.slice(prefix.length))
  ) {
    throw invalid;
  }
  return url.href;
}

/** Only an original article upload may supply an editorial photo. */
export function articlePhotoUrl(source: string, cdnBaseUrl: string): string | null {
  try {
    return cdnAssetUrl(source, cdnBaseUrl, HERO_PREFIX);
  } catch {
    return null;
  }
}

/** Public links handed to Meta must be credential-free and confined to the media bucket. */
export function publicCardUrl(source: string, cdnBaseUrl: string): string {
  return cdnAssetUrl(source, cdnBaseUrl, SOCIAL_CARD_PREFIX);
}

async function loadPhoto(url: string, options: RemoteImageOptions): Promise<Buffer> {
  let photo: Buffer;
  let mime: string;
  try {
    const response = await guardedGet(url, {
      accept: ACCEPTED_TYPES.join(', '),
      timeoutMs: PHOTO_TIMEOUT_MS,
      maxRedirects: 0,
      fetch: options.fetch,
      resolveDns: options.resolveDns,
    });
    mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (response.status !== 200 || !ACCEPTED_TYPES.includes(mime)) {
      await response.body?.cancel();
      const Failure =
        response.status === 404 || response.status === 410 || response.status === 200
          ? MissingPhotoError
          : BadGatewayError;
      throw new Failure('The CDN did not return a supported hero image.');
    }
    photo = await readBodyCapped(response, MAX_IMAGE_BYTES);
  } catch (error) {
    if (error instanceof RemoteBodyTooLargeError) throw new UnprocessableEntityError(error.message);
    if (error instanceof BadGatewayError) throw error;
    throw new BadGatewayError('Could not download the hero image from the CDN.');
  }

  // Check the actual raster type and dimensions before the compositor decodes the pixels.
  const metadata = photo.length
    ? await sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS })
        .metadata()
        .catch(() => null)
    : null;
  if (!metadata || `image/${metadata.format}` !== mime)
    throw new InvalidPhotoError('The hero image could not be decoded as its declared type.');
  if (
    metadata.width < MIN_IMAGE_WIDTH ||
    metadata.height < MIN_IMAGE_HEIGHT ||
    metadata.width * metadata.height > MAX_INPUT_PIXELS
  ) {
    throw new UnprocessableEntityError(
      `Use a valid hero image of at least ${MIN_IMAGE_WIDTH} × ${MIN_IMAGE_HEIGHT} and at most ${MAX_INPUT_PIXELS / 1_000_000} megapixels.`,
    );
  }
  return photo;
}

/** All layouts use the same origin, byte, format, resolution and headline checks. */
export async function loadArticleArtwork(
  article: Pick<Article, 'title' | 'heroImage'>,
  cdnBaseUrl: string,
  options: RemoteImageOptions = {},
): Promise<SocialCardOptions> {
  const headline = article.title.trim();
  if (!headline || headline.length > MAX_HEADLINE_LENGTH) {
    throw new UnprocessableEntityError(
      `Use a headline of 1 to ${MAX_HEADLINE_LENGTH} characters for the social card.`,
    );
  }
  if (!article.heroImage?.url)
    throw new UnprocessableEntityError('Add a hero image to preview the social card.');
  const photo = await loadPhoto(
    cdnAssetUrl(article.heroImage.url, cdnBaseUrl, HERO_PREFIX),
    options,
  );
  return { photo, headline };
}

/** Shared by private previews and channel adapters. Never stores or publishes a card. */
export async function renderArticleCard(
  article: Pick<Article, 'title' | 'heroImage'>,
  cdnBaseUrl: string,
  options: RemoteImageOptions = {},
): Promise<Buffer> {
  return generateInstagramCard(await loadArticleArtwork(article, cdnBaseUrl, options));
}
