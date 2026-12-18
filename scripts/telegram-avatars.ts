/** Build the channel and discussion group portraits with bun scripts/telegram-avatars.ts. */
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SUPPORTED_LANGUAGES } from '@gwj/shared-types';
import sharp from 'sharp';

const root = resolve(import.meta.dir, '..');
const output = resolve(root, 'docs/brand/telegram');
const monogram = await readFile(resolve(root, 'packages/frontend/public/brand/gwj.svg'), 'utf8');
const fontfile = resolve(root, 'packages/backend/assets/fonts/LibreFranklin.ttf');
const ink = '#0C0D0F';
const paper = '#FFFFFF';
const size = 1080;
const markWidth = 748;
const markTop = 215;
const labelCenter = 824;
const labelTracking = 11 * 1024; // Pango expresses letter spacing in 1/1024 px.
const center = (width: number) => Math.round((size - width) / 2);
const variants = [
  { kind: 'channel', background: ink, foreground: paper },
  { kind: 'group', background: paper, foreground: ink },
];

await mkdir(output, { recursive: true });
for (const { kind, background, foreground } of variants) {
  // Keep the full square for upload. Both layers fit within Telegram's circular crop.
  const mark = await sharp(Buffer.from(monogram.replace(ink, foreground)))
    .resize(markWidth)
    .png()
    .toBuffer();

  for (const language of SUPPORTED_LANGUAGES) {
    const label = await sharp({
      text: {
        text: `<span foreground="${foreground}" letter_spacing="${labelTracking}">${language.toUpperCase()}</span>`,
        font: 'Libre Franklin ExtraBold 226',
        fontfile,
        rgba: true,
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });

    await sharp({ create: { width: size, height: size, channels: 3, background } })
      .composite([
        { input: mark, left: center(markWidth), top: markTop },
        {
          input: label.data,
          left: center(label.info.width),
          top: labelCenter - Math.round(label.info.height / 2),
        },
      ])
      .png({ compressionLevel: 9 })
      .toFile(resolve(output, `${kind}-${language}.png`));
  }
}
