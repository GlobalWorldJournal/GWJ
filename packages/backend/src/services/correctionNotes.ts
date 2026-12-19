import { CorrectionInputSchema, type Correction } from '@gwj/shared-types';
import { BadRequestError } from '../errors';

// Only a standalone closing notice in GWJ house style. Quotes, headings,
// lists and discussion of a correction in the article remain ordinary prose.
export function closingNotice(body: string) {
  const match =
    /\r?\n[ \t]*\r?\n\*\*(?:Correction|Corrección|Rectificatif)[.:]\*\*[ \t]+([^\n\r]+)$/iu.exec(
      body.trimEnd(),
    );
  if (!match) return null;
  const text = CorrectionInputSchema.safeParse({ text: match[1] });
  const copy = body.slice(0, match.index).trimEnd();
  if (!text.success || !copy || /[*_[\]<>]/u.test(text.data.text))
    throw new BadRequestError(
      'Use a separate plain-text correction note of at most 1000 characters.',
    );
  return { body: copy, text: text.data.text };
}

export function appendNote(notes: Correction[], text: string, now = new Date()) {
  const clean = text.trim();
  return notes.some((note) => note.text.trim() === clean)
    ? notes
    : [...notes, { text: clean, at: now.toISOString() }];
}
