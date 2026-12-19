import { z } from 'zod';
import { CorrectionSchema, SLUG_PATTERN } from './article';
import { type Language, localePrefix } from './language';

export const SOCIAL_DELIVERY_LIMIT = 60;

const destination = z.object({
  channel: z.enum(['instagram', 'instagram-story', 'threads']),
  language: z.enum(['en', 'es']),
});

function localArticle(language: Language, path: string): boolean {
  const prefix = `${localePrefix(language)}/article/`;
  return path.startsWith(prefix) && SLUG_PATTERN.test(path.slice(prefix.length));
}

/** Safe operator view. Only published articles can have a headline and local path. */
export const SocialDeliverySchema = destination
  .extend({
    status: z.enum(['confirmed', 'pending', 'retrying', 'review', 'skipped', 'withdrawn']),
    title: z.string().min(1).nullable(),
    path: z.string().nullable(),
    createdAt: z.string().datetime(),
    nextAttemptAt: z.string().datetime().nullable(),
    confirmedAt: z.string().datetime().nullable(),
  })
  .strict()
  .refine(({ title, path, language }) => {
    if (title === null || path === null) return title === null && path === null;
    return localArticle(language, path);
  }, 'Expected a local article in the matching edition');

const correctionReview = destination
  .extend({
    title: z.string().min(1),
    path: z.string(),
    correction: CorrectionSchema,
  })
  .strict()
  .refine(
    ({ path, language }) => localArticle(language, path),
    'Expected a local article in the matching edition',
  );

export type SocialDelivery = z.infer<typeof SocialDeliverySchema>;
export const SocialDeliveriesSchema = z
  .object({
    data: z.array(SocialDeliverySchema).max(SOCIAL_DELIVERY_LIMIT),
    corrections: z.array(correctionReview).max(SOCIAL_DELIVERY_LIMIT).optional(),
  })
  .strict();
export type SocialDeliveries = z.infer<typeof SocialDeliveriesSchema>;
