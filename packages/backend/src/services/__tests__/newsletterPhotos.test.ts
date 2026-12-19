import { describe, expect, it, spyOn } from 'bun:test';
import type { Article } from '@gwj/shared-types';
import { validateImageBuffer } from '@gwj/shared-types/image-validation';
import sharp from 'sharp';
import { truncatedPngBuffer, validPngBuffer } from '../../__tests__/imageFixtures';
import { UnprocessableEntityError } from '../../errors';
import { articlePhotoUrl } from '../articleCardService';
import { prepareNewsletterPhotos } from '../newsletterPhotos';
import type { UploadService } from '../uploadService';

const cdn = 'https://cdn.example.test/content';
const resolveDns = async () => [{ address: '93.184.216.34', family: 4 }];
const image = (bytes: Buffer, mime = 'image/png') =>
  new Response(bytes, { headers: { 'Content-Type': mime } });

function story(id: string): Article {
  const url = `${cdn}/articles/${id}.webp`;
  return {
    id,
    title: id,
    heroImage: { url, alt: id, caption: 'Caption', variants: [{ width: 400, url }] },
  } as Article;
}

function capture() {
  const saved = new Map<string, Buffer>();
  const storeImage: UploadService['storeImage'] = async (buffer, filename, mime, prefix) => {
    if (!validateImageBuffer(buffer, { declaredMime: mime }).ok)
      throw new UnprocessableEntityError();
    const url = `${cdn}/${prefix}${saved.size}-${filename}`;
    saved.set(url, buffer);
    return { url, variants: [] };
  };
  return { storeImage, saved };
}

it('only accepts flat, credential-free article URLs on the configured CDN', () => {
  const photo = `${cdn}/articles/hero.webp`;
  expect(articlePhotoUrl(photo, `${cdn}/`)).toBe(photo);
  for (const invalid of [
    'broken',
    photo.replace('https:', 'http:'),
    photo.replace('https://', 'https://someone@'),
    photo.replace('cdn.example', 'external.example'),
    `${photo}?token=secret`,
    `${cdn}/articles/newsletter/thumb.jpg`,
    `${cdn}/articles/social-cards/card.jpg`,
  ]) {
    expect(articlePhotoUrl(invalid, cdn)).toBeNull();
  }
});

describe('prepareNewsletterPhotos', () => {
  it('stores a proportional JPEG lead and 3:2 thumbnails without altering the source', async () => {
    const webp = await sharp(validPngBuffer(1600, 900)).webp().toBuffer();
    const originals = [story('lead'), story('brief'), { ...story('empty'), heroImage: undefined }];
    const before = structuredClone(originals);
    const storage = capture();
    const result = await prepareNewsletterPhotos(originals, cdn, storage, {
      resolveDns,
      fetch: async () => image(webp, 'image/webp'),
    });
    expect(originals).toEqual(before);
    expect(result[2]).toEqual(originals[2]);
    expect(storage.saved.size).toBe(2);
    for (const [index, { id, heroImage }] of result.slice(0, 2).entries()) {
      const dimensions = index === 0 ? { width: 1104, height: 621 } : { width: 600, height: 400 };
      if (!heroImage) throw new Error('missing JPEG');
      expect(heroImage.url).toStartWith(`${cdn}/articles/newsletter/`);
      expect(heroImage.url).toEndWith('.jpg');
      expect(heroImage).toEqual({ url: heroImage.url, alt: id, caption: 'Caption', ...dimensions });
      const bytes = storage.saved.get(heroImage.url);
      if (!bytes) throw new Error('missing uploaded bytes');
      expect(await sharp(bytes).metadata()).toMatchObject({ format: 'jpeg', ...dimensions });
    }
  });

  it('keeps small leads at native size and bounds extreme crops', async () => {
    for (const [w, h, width, height] of [
      [640, 427, 640, 427],
      [1600, 400, 1104, 400],
      [800, 1600, 800, 1104],
    ] as const) {
      const [lead] = await prepareNewsletterPhotos([story('lead')], cdn, capture(), {
        resolveDns,
        fetch: async () => image(validPngBuffer(w, h)),
      });
      expect(lead?.heroImage).toMatchObject({ width, height });
    }
  });

  it('drops unusable photos and isolates temporary fetch and storage failures', async () => {
    const stories = ['upload', 'absent', 'broken', 'retry', 'good', 'small', 'corrupt'].map(story);
    stories.push({ ...story('external'), heroImage: { url: 'https://other.test/a.jpg', alt: '' } });
    const storage = capture();
    const requests: string[] = [];
    const result = await prepareNewsletterPhotos(
      stories,
      cdn,
      {
        storeImage: async (...args) => {
          if ((await sharp(args[0]).metadata()).width === 800) {
            throw new UnprocessableEntityError('temporary upload failure');
          }
          return storage.storeImage(...args);
        },
      },
      {
        resolveDns,
        fetch: async (input) => {
          const name = String(input).split('/').pop() ?? '';
          requests.push(name);
          if (name === 'absent.webp') return new Response(null, { status: 404 });
          if (name === 'retry.webp') return new Response(null, { status: 503 });
          if (name === 'broken.webp') return image(truncatedPngBuffer());
          if (name === 'small.webp') return image(validPngBuffer(400, 300));
          if (name === 'corrupt.webp') return image(Buffer.from('not a picture'));
          return image(validPngBuffer());
        },
      },
    );
    expect(requests).not.toContain('a.jpg');
    expect(result[0]).toEqual(stories[0]);
    expect(result[1]?.heroImage).toBeUndefined();
    expect(result[2]?.heroImage).toBeUndefined();
    expect(result[3]).toEqual(stories[3]);
    expect(result[4]?.heroImage?.url).toEndWith('.jpg');
    expect(result[5]).toEqual(stories[5]);
    expect(result[6]?.heroImage).toBeUndefined();
    expect(result[7]?.heroImage).toBeUndefined();
  });

  it('limits work to two photos and returns at the deadline even if storage stalls', async () => {
    const deadline = new AbortController();
    const timer = spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const stories = ['one', 'two', 'three'].map(story);
    let started = 0;
    try {
      const result = await prepareNewsletterPhotos(
        stories,
        cdn,
        {
          storeImage: async () => {
            started++;
            if (started === 2) deadline.abort();
            return new Promise<never>(() => undefined);
          },
        },
        { resolveDns, fetch: async () => image(validPngBuffer()) },
      );
      expect(started).toBe(2);
      expect(result).toEqual(stories);
    } finally {
      timer.mockRestore();
    }
  });
});
