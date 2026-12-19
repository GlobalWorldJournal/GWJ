import { isFeaturedWithPhoto, type Language, type SocialSelection } from '@gwj/shared-types';
import { z } from 'zod';
import type { Env } from '../env';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_TOPICS = 20;
const tags = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^*]+$/),
  )
  .max(MAX_TOPICS);
const hour = z.number().int().min(0).max(23);
const selection = z
  .object({
    tags,
    urgentTags: tags.optional(),
    hoursUtc: z
      .tuple([hour, hour])
      .refine(([start, end]) => start !== end)
      .optional(),
  })
  .strict();
const edition = z
  .object({
    instagram: selection.extend({ stories: z.boolean().optional() }).optional(),
    threads: selection.extend({ allowText: z.boolean().optional() }).optional(),
  })
  .strict();
const rules = z.object({ en: edition.optional(), es: edition.optional() }).strict();

export const socialPublishingRules = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (!value || value === '-') return undefined;
    try {
      return rules.parse(JSON.parse(value));
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Expected edition-specific Instagram or Threads rules. See docs/social-publishing.md.',
      });
      return z.NEVER;
    }
  })
  .optional();

function topic(tag: string) {
  return tag.normalize('NFC').trim().toLowerCase();
}

/** Configured topics replace front-page selection only for that destination.
 * A priority tag can lift a time restriction but never qualify a story on its own. */
export function socialSelection(
  env: Pick<Env, 'SOCIAL_PUBLISHING_RULES'>,
  language: Language,
  destination: 'instagram' | 'instagram-story' | 'threads',
) {
  const config = language === 'fr' ? undefined : env.SOCIAL_PUBLISHING_RULES?.[language];
  const rule = destination === 'threads' ? config?.threads : config?.instagram;
  const text = destination === 'threads' && config?.threads?.allowText === true;
  const allowStory = destination !== 'instagram-story' || config?.instagram?.stories === true;
  const allowed = new Set(rule?.tags.map(topic));
  const urgent = new Set(rule?.urgentTags?.map(topic));

  function shouldPublish(story: SocialSelection): boolean {
    if (!rule) return isFeaturedWithPhoto(story);
    if (!allowStory || (!story.heroImage?.url && !text)) return false;
    // Never use the topic policy to resurface an old article or stale backlog.
    const first = story.firstPublishedAt ?? story.publishedAt;
    const age = Date.now() - (first instanceof Date ? first.getTime() : Date.parse(first ?? ''));
    return age >= 0 && age < DAY_MS && Boolean(story.tags?.some((tag) => allowed.has(topic(tag))));
  }

  function deferUntil(article: { tags: readonly string[] }, now: Date): Date | undefined {
    const window = rule?.hoursUtc;
    if (!window || article.tags.some((tag) => urgent.has(topic(tag)))) return;
    const [start, end] = window;
    const hour = now.getUTCHours();
    const open = start < end ? hour >= start && hour < end : hour >= start || hour < end;
    if (open) return;
    const next = new Date(now);
    next.setUTCHours(start, 0, 0, 0);
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  return { shouldPublish, deferUntil };
}
