import { describe, expect, it } from 'bun:test';
import sharp from 'sharp';
import { MAX_IMAGE_BYTES } from '@gwj/shared-types/image-validation';
import { tooSmallPngBuffer, validGifBuffer, validPngBuffer } from '../../__tests__/imageFixtures';
import { publicCardUrl, renderArticleCard } from '../articleCardService';

const cdn = 'https://cdn.example.test/content';
const hero = `${cdn}/articles/hero.png`;
const article = (url = hero) => ({
  title: 'Una nueva mirada al mundo',
  heroImage: { url, alt: '' },
});
const resolveDns = async () => [{ address: '93.184.216.34', family: 4 }];

function image(body: Uint8Array, headers: Record<string, string> = {}) {
  return new Response(body, { headers: { 'content-type': 'image/png', ...headers } });
}

describe('publicCardUrl', () => {
  it('only accepts public JPEGs in the CloudFront-readable article card folder', () => {
    const card = `${cdn}/articles/social-cards/lead.jpg`;
    expect(publicCardUrl(card, `${cdn}/`)).toBe(card);
    for (const url of [
      `${cdn}/social-cards/lead.jpg`,
      `${cdn}/articles/lead.jpg`,
      `${cdn}/articles/social-cards/lead.webp`,
      `${cdn}/articles/social-cards/sub/lead.jpg`,
      `${cdn}/articles/social-cards/../lead.jpg`,
      card.replace('https:', 'http:'),
      card.replace('cdn.example.test', 'other.example.test'),
      card.replace('https://', 'https://user@'),
      `${card}?token=test`,
      `${card}#fragment`,
    ]) {
      expect(() => publicCardUrl(url, cdn)).toThrow('Invalid public card URL');
    }
  });
});

describe('renderArticleCard', () => {
  it('reads one optimized WebP hero with a timeout and returns a portrait JPEG', async () => {
    const urls: string[] = [];
    const webp = `${cdn}/articles/9a1342-buenos-aires.webp`;
    const card = await renderArticleCard(article(webp), `${cdn}/`, {
      resolveDns,
      fetch: async (input, init) => {
        urls.push(String(input));
        expect(init?.redirect).toBe('manual');
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        return image(await sharp(validPngBuffer()).webp().toBuffer(), {
          'content-type': 'image/webp',
        });
      },
    });
    expect(urls).toEqual([webp]);
    expect(await sharp(card).metadata()).toMatchObject({
      format: 'jpeg',
      width: 1080,
      height: 1350,
    });
  });

  it('does not contact the network for missing content or non-upload URLs', async () => {
    let lookups = 0;
    const options = {
      resolveDns: async () => {
        lookups++;
        return [];
      },
    };
    for (const input of [
      { title: 'No photo' },
      { ...article(), title: '  ' },
      { ...article(), title: 'a'.repeat(1025) },
      ...[
        'invalid',
        'https://cdn.example.test/articles/photo.png',
        'https://other.example.test/content/articles/hero.png',
        'https://user@cdn.example.test/content/articles/hero.png',
        hero.replace('https:', 'http:'),
        hero.replace('.test', '.test:8443'),
        `${hero}?size=240`,
        `${hero}#a`,
        `${cdn}/ads/ad.png`,
        `${cdn}/articles/../ads/ad.png`,
        `${cdn}/articles/nested%2Fhero.png`,
        `${cdn}/articles/social-cards/lead.jpg`,
      ].map(article),
    ]) {
      await expect(renderArticleCard(input, cdn, options)).rejects.toMatchObject({ status: 422 });
    }
    expect(lookups).toBe(0);
  });

  it('blocks private addresses and never follows redirects off the CDN', async () => {
    const urls: string[] = [];
    const fetch = async (input: Parameters<typeof globalThis.fetch>[0]) => {
      urls.push(String(input));
      return new Response(null, {
        status: 302,
        headers: { location: 'https://other.example.test/hero' },
      });
    };
    await expect(
      renderArticleCard(article(), cdn, {
        resolveDns: async () => [{ address: '127.0.0.1', family: 4 }],
        fetch,
      }),
    ).rejects.toMatchObject({ status: 502 });
    expect(urls).toHaveLength(0);
    await expect(renderArticleCard(article(), cdn, { resolveDns, fetch })).rejects.toMatchObject({
      status: 502,
    });
    expect(urls).toEqual([hero]);
  });

  it('rejects a bad MIME, corrupt, undersized, or oversized body', async () => {
    const png = validPngBuffer();
    for (const response of [
      image(png, { 'content-type': 'text/html' }),
      image(png, { 'content-type': 'image/jpeg' }),
      image(new Uint8Array()),
      image(new Uint8Array([1, 2, 3])),
      image(tooSmallPngBuffer()),
      image(validGifBuffer(6000, 6000), { 'content-type': 'image/gif' }),
      image(png, { 'content-length': String(MAX_IMAGE_BYTES + 1) }),
      image(new Uint8Array(MAX_IMAGE_BYTES + 1)),
      image(png, { 'content-length': String(png.length + 1) }),
    ]) {
      await expect(
        renderArticleCard(article(), cdn, { resolveDns, fetch: async () => response }),
      ).rejects.toThrow();
    }
  });
});
