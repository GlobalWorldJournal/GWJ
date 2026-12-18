/**
 * Rebuild the checked-in brand exports from the artwork, with the same Sharp
 * already used for newsroom images. Run from the repo root with bun scripts/brand.ts.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';

const publicRoot = resolve(import.meta.dir, '../packages/frontend/public');
const asset = (path: string) => resolve(publicRoot, path);
const ink = '#0C0D0F';
const paper = '#FFFFFF';
const monogram = await readFile(asset('brand/gwj.svg'), 'utf8');
const masthead = await readFile(asset('brand/masthead.svg'), 'utf8');
const inverseMark = monogram.replace(ink, paper);
await writeFile(asset('logo-icon.svg'), monogram);
await writeFile(
  resolve(import.meta.dir, '../packages/backend/assets/brand/logo-mark.svg'),
  inverseMark,
);

// The favicon has sturdier hairlines than the avatar for small browser tabs.
await sharp(asset('favicon.svg')).resize(64).png().toFile(asset('favicon.png'));
for (const [size, name] of [
  [180, 'apple-touch-icon'],
  [192, 'icon-192'],
  [512, 'icon-512'],
  [1080, 'brand/avatar'],
] as const) {
  await sharp(asset('brand/avatar.svg'))
    .resize(size)
    .png()
    .toFile(asset(`${name}.png`));
}

// Fit even the outer corners of the initials inside the 80% maskable safe circle.
const maskSize = 512;
const maskMark = await sharp(Buffer.from(inverseMark)).resize(336).png().toBuffer();
await sharp({ create: { width: maskSize, height: maskSize, channels: 3, background: ink } })
  .composite([{ input: maskMark, gravity: 'center' }])
  .png()
  .toFile(asset('icon-maskable-512.png'));

// Email clients render the opaque PNG at half its natural width.
await sharp(Buffer.from(masthead))
  .resize(1104)
  .flatten({ background: paper })
  .png()
  .toFile(asset('brand/masthead.png'));

async function artwork(svg: string, width: number, left: number, top: number) {
  const input = await sharp(Buffer.from(svg)).resize(width).png().toBuffer();
  return { input, left, top };
}

// The profile banner keeps its lower left free for an overlapping avatar.
await sharp({ create: { width: 1500, height: 500, channels: 3, background: paper } })
  .composite([await artwork(masthead, 1200, 150, 185)])
  .png()
  .toFile(asset('brand/banner.png'));

await sharp({ create: { width: 1200, height: 630, channels: 3, background: ink } })
  .composite([
    await artwork(inverseMark, 440, 380, 105),
    await artwork(masthead.replace(ink, paper), 1000, 100, 448),
  ])
  .png()
  .toFile(asset('brand/share.png'));
