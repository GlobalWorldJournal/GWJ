import { describe, expect, it } from 'bun:test';
import sharp from 'sharp';
import { renderArticleCarouselSlide, renderArticleStory } from '../articleStoryService';
import { tooSmallPngBuffer, validPngBuffer } from '../../__tests__/imageFixtures';

const cdn = 'https://cdn.example.test';
const article = {
  title: 'La ciudad inaugura un puente & renueva el paseo',
  language: 'es',
  category: 'World',
  heroImage: { url: `${cdn}/articles/bridge.png`, alt: 'Un puente al amanecer.' },
  deck: 'El nuevo puente une dos barrios.',
  body: 'El nuevo puente une **dos barrios**.',
} as const;

function fixture(photo: Buffer) {
  const urls: string[] = [];
  return {
    urls,
    resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
    fetch: async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      urls.push(String(input));
      expect(init?.redirect).toBe('manual');
      return new Response(new Uint8Array(photo), { headers: { 'content-type': 'image/png' } });
    },
  };
}

describe('renderArticleStory', () => {
  it('renders the mark, section, headline and profile direction inside both safe areas', async () => {
    const input = fixture(validPngBuffer(720, 1280));
    const jpeg = await renderArticleStory({ ...article, title: 'W'.repeat(970) }, cdn, input);
    expect(input.urls).toEqual([article.heroImage.url]);
    expect(await sharp(jpeg).metadata()).toMatchObject({
      width: 1080,
      height: 1920,
      format: 'jpeg',
    });
    const pixels = await sharp(jpeg).greyscale().raw().toBuffer();
    const whitePixels = (start: number, end: number) =>
      pixels.subarray(1080 * start, 1080 * end).filter((n) => n > 220).length;
    expect(whitePixels(0, 266)).toBe(0);
    expect(whitePixels(272, 347)).toBeGreaterThan(1800);
    expect(whitePixels(858, 1450)).toBeGreaterThan(8000);
    expect(whitePixels(1480, 1551)).toBeGreaterThan(1000);
    expect(whitePixels(1555, 1920)).toBe(0);
    expect(pixels.some((n, i) => n > 220 && (i % 1080 < 64 || i % 1080 > 1016))).toBe(false);
  });

  it('preserves both ends of a landscape instead of losing subjects at its edges', async () => {
    const photo = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: '#000' },
    })
      .composite(
        [0, 1480].map((left) => ({
          input: { create: { width: 120, height: 900, channels: 3 as const, background: '#fff' } },
          top: 0,
          left,
        })),
      )
      .png()
      .toBuffer();
    const jpeg = await renderArticleStory(article, cdn, fixture(photo));
    const strip = await sharp(jpeg)
      .extract({ left: 0, top: 750, width: 1080, height: 1 })
      .greyscale()
      .raw()
      .toBuffer();
    expect(strip[40]).toBeGreaterThan(220);
    expect(strip[540]).toBeLessThan(30);
    expect(strip[1039]).toBeGreaterThan(220);
  });

  it('localizes the profile direction independently of the headline and escapes markup', async () => {
    const input = fixture(validPngBuffer(720, 1280));
    const directions: Buffer[] = [];
    for (const language of ['en', 'es', 'fr'] as const) {
      const jpeg = await renderArticleStory(
        { ...article, language, title: '<span> Élysée & Madrid' },
        cdn,
        input,
      );
      const text = await sharp(jpeg)
        .extract({ left: 64, top: 1480, width: 952, height: 72 })
        .greyscale()
        .raw()
        .toBuffer();
      expect(text.some((n) => n > 210)).toBe(true);
      expect(directions.some((earlier) => earlier.equals(text))).toBe(false);
      directions.push(text);
    }
  });

  it('applies the same CDN origin, headline and image checks to every layout', async () => {
    const input = fixture(tooSmallPngBuffer());
    const unsafe = { ...article, heroImage: { url: `${cdn}/ads/bridge.png`, alt: '' } };
    await expect(renderArticleStory(unsafe, cdn, input)).rejects.toMatchObject({ status: 422 });
    await expect(renderArticleStory({ ...article, title: ' ' }, cdn, input)).rejects.toMatchObject({
      status: 422,
    });
    for (const slide of [1, 2, 3] as const) {
      await expect(renderArticleCarouselSlide(unsafe, cdn, slide, input)).rejects.toMatchObject({
        status: 422,
      });
    }
    expect(input.urls).toEqual([]);
    await expect(renderArticleStory(article, cdn, input)).rejects.toMatchObject({ status: 422 });
    await expect(renderArticleCarouselSlide(article, cdn, 2, input)).rejects.toMatchObject({
      status: 422,
    });
  });
});

describe('renderArticleCarouselSlide', () => {
  it('builds three distinct portrait JPEGs for the same article, one download at a time', async () => {
    const input = fixture(validPngBuffer(1200, 675));
    const slides: Buffer[] = [];
    for (const slide of [1, 2, 3] as const) {
      const jpeg = await renderArticleCarouselSlide(article, cdn, slide, input);
      expect(await sharp(jpeg).metadata()).toMatchObject({
        format: 'jpeg',
        width: 1080,
        height: 1350,
      });
      expect(slides.some((earlier) => earlier.equals(jpeg))).toBe(false);
      slides.push(jpeg);
    }
    expect(input.urls).toEqual(Array(3).fill(article.heroImage.url));
  });

  it('uses the whole plain-text lead if the deck repeats the headline', async () => {
    const input = fixture(validPngBuffer());
    const original = await renderArticleCarouselSlide(article, cdn, 2, input);
    const duplicate = { ...article, deck: `${article.title.toUpperCase()}.` };
    const fallback = await renderArticleCarouselSlide(duplicate, cdn, 2, input);
    expect(original.equals(fallback)).toBe(true);
  });

  it('declines to truncate or invent carousel context', async () => {
    const input = fixture(validPngBuffer());
    for (const body of [
      '# Una imagen',
      'Un dato importante. '.repeat(65),
      '![Un puente](foto.png)',
    ]) {
      await expect(
        renderArticleCarouselSlide({ ...article, deck: '', body }, cdn, 2, input),
      ).rejects.toMatchObject({ status: 422 });
    }
  });
});
