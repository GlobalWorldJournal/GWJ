import {
  type Article,
  ArticleInputSchema,
  type ArticleUpdate,
  CorrectionInputSchema,
  LanguageSchema,
  otherLanguageOf,
  wrongLanguageFields,
} from '@gwj/shared-types';
import { z } from 'zod';
import { RECORD_ID_PATTERN } from '../db/ids';
import { closingNotice } from '../services/correctionNotes';

const articleId = z.string().regex(RECORD_ID_PATTERN);
const reviewedVersion = z
  .object({
    id: articleId,
    updatedAt: z.string().datetime({ precision: 3 }),
    originalTitle: z.string().min(1),
    language: LanguageSchema,
  })
  .strict();

// Only copy and metadata. Editing a slug, status, author, edition, schedule,
// rank or translation group is outside this review, even in a supplied file.
const editedCopy = ArticleInputSchema.pick({ title: true, body: true })
  .extend({
    deck: z.string().min(1),
    kicker: z.string().min(1),
    tags: z.array(z.string().min(1)).min(3).max(6),
    heroImage: z.null().optional(),
    seo: z
      .object({
        metaTitle: z.string().min(1).max(60),
        metaDescription: z.string().min(1).max(155),
        ogImage: z.literal('').optional(),
      })
      .strict(),
  })
  .strict();

const entry = z.union([
  reviewedVersion.extend({ patch: editedCopy, correction: CorrectionInputSchema.shape.text }),
  reviewedVersion.extend({ patch: z.object({}).strict(), correction: z.null() }),
]);

export const reviewPackage = z
  .array(entry)
  .nonempty()
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Repeated article id');
export type Review = z.infer<typeof entry>;

export const reviewFile = new URL('../../../../docs/editorial/2026-12-18.json', import.meta.url);

export class ReviewError extends Error {}

export function reviewCommand(args: string[]) {
  const stdin = args[0] === '--stdin';
  const rest = stdin ? args.slice(1) : args;
  if (rest.length === 0) return { stdin, mode: 'check' as const, id: undefined };
  if (rest.length === 1 && articleId.safeParse(rest[0]).success)
    return { stdin, mode: 'check' as const, id: rest[0] };
  const apply = z
    .tuple([z.literal('--apply'), articleId, z.literal('--target-database=gwj')])
    .safeParse(rest);
  if (!apply.success)
    throw new ReviewError('Expected [--stdin] [ID | --apply ID --target-database=gwj]');
  return { stdin, mode: 'apply' as const, id: apply.data[1] };
}

export function selectReview(rows: Review[], id: string) {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) throw new ReviewError('No such ID in the review package');
  return row;
}

type Current = Pick<Article, 'id' | 'title' | 'updatedAt' | 'language' | 'status' | 'body'>;

export function planReview(row: Review, current: Current): ArticleUpdate {
  if (
    current.id !== row.id ||
    current.title !== row.originalTitle ||
    current.updatedAt !== row.updatedAt ||
    current.language !== row.language ||
    current.status !== 'published'
  ) {
    throw new ReviewError('Published article does not match the reviewed version');
  }
  const expectedUpdatedAt = row.updatedAt;
  const notice = closingNotice(current.body);
  if (row.correction === null) {
    if (!notice) throw new ReviewError('Missing closing correction');
    if (otherLanguageOf(current.body, row.language))
      throw new ReviewError('Existing copy and edition disagree');
    // Send the unchanged body: articleService extracts and dates the original
    // note under the same lock that guards expectedUpdatedAt and the revision.
    return { expectedUpdatedAt, body: current.body };
  }
  const { title, body, deck, seo } = row.patch;
  if (!title.trim() || !body) throw new ReviewError('Missing editorial copy');
  if (notice || closingNotice(body))
    throw new ReviewError('Resolve embedded corrections before replacing copy');
  const wrong = wrongLanguageFields(
    { title, body, deck, 'seo.metaDescription': seo.metaDescription },
    row.language,
  );
  if (wrong.length || otherLanguageOf(row.correction, row.language))
    throw new ReviewError('Editorial text and edition disagree');
  return { ...row.patch, expectedUpdatedAt, correction: { text: row.correction } };
}
