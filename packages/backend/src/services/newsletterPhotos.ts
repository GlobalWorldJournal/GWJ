import type { Article } from '@gwj/shared-types';
import {
  MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH,
  validateImageBuffer,
} from '@gwj/shared-types/image-validation';
import sharp from 'sharp';
import { logger } from '../logger';
import {
  InvalidPhotoError,
  loadArticleArtwork,
  MAX_INPUT_PIXELS,
  MissingPhotoError,
} from './articleCardService';
import type { RemoteImageOptions } from './remoteImageService';
import type { UploadService } from './uploadService';

const LEAD_WIDTH = 1104; // Twice the displayed width.
const JPEG_QUALITY = 80;
const CONCURRENCY = 2;
const ISSUE_TIMEOUT_MS = 10_000;
const PHOTO_PREFIX = 'articles/newsletter/';

/** Preserve the lead's proportions except for panoramas below the storage floor and tall portraits. */
async function mailPhoto(photo: Buffer, lead: boolean) {
  // A truncated file can still have readable dimensions in sharp's header check.
  const source = validateImageBuffer(photo);
  if (!source.ok) return null;
  const width = lead ? Math.min(LEAD_WIDTH, source.width) : MIN_IMAGE_WIDTH;
  const height = lead
    ? Math.max(
        MIN_IMAGE_HEIGHT,
        Math.min(LEAD_WIDTH, Math.round((source.height * width) / source.width)),
      )
    : MIN_IMAGE_HEIGHT;
  return sharp(photo, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(width, height, { fit: 'cover', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer({ resolveWithObject: true });
}

/** Make JPEGs once per issue. A temporary CDN, conversion or storage failure keeps the original. */
export async function prepareNewsletterPhotos(
  articles: readonly Article[],
  cdnBaseUrl: string,
  storage: Pick<UploadService, 'storeImage'>,
  options: RemoteImageOptions = {},
): Promise<Article[]> {
  const result = [...articles];
  const queue = articles.entries();
  const deadline = AbortSignal.timeout(ISSUE_TIMEOUT_MS);
  const remote: RemoteImageOptions = {
    resolveDns: options.resolveDns,
    fetch: (input, init) =>
      (options.fetch ?? fetch)(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
      }),
  };

  async function worker() {
    for (const [index, article] of queue) {
      if (deadline.aborted) return;
      if (!article.heroImage) continue;
      try {
        const source = await loadArticleArtwork(article, cdnBaseUrl, remote).catch((error) => {
          if (error instanceof MissingPhotoError || error instanceof InvalidPhotoError) return null;
          throw error;
        });
        if (deadline.aborted) return;
        const jpeg = source && (await mailPhoto(source.photo, index === 0));
        if (deadline.aborted) return;
        if (!jpeg) {
          result[index] = { ...article, heroImage: undefined };
          continue;
        }
        const { url } = await storage.storeImage(
          jpeg.data,
          'photo.jpg',
          'image/jpeg',
          PHOTO_PREFIX,
        );
        if (deadline.aborted) return;
        const { alt, caption } = article.heroImage;
        const { width, height } = jpeg.info;
        result[index] = { ...article, heroImage: { url, alt, caption, width, height } };
      } catch (error) {
        logger.warn('newsletter photo unavailable', {
          articleId: article.id,
          error: String(error),
        });
      }
    }
  }

  // Storage and DNS may outlive the deadline. No late completion may change a sent issue.
  const expired = new Promise<void>((resolve) =>
    deadline.addEventListener('abort', () => resolve(), { once: true }),
  );
  await Promise.race([Promise.all(Array.from({ length: CONCURRENCY }, worker)), expired]);
  return result;
}
