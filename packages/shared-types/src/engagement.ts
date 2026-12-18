import { z } from 'zod';
import { LanguageSchema } from './language';

/** Fixed traffic buckets. Never send the referring URL or search terms. */
export const ENGAGEMENT_SOURCES = [
  'instagram',
  'threads',
  'telegram',
  'newsletter',
  'search',
  'other',
] as const;
/** signup means a successful signup request, not a confirmed subscription. */
export const ENGAGEMENT_EVENTS = ['open', 'read', 'next', 'signup'] as const;
export const EngagementSourceSchema = z.enum(ENGAGEMENT_SOURCES);
export const EngagementEventSchema = z.enum(ENGAGEMENT_EVENTS);
export type EngagementSource = z.infer<typeof EngagementSourceSchema>;
export type EngagementEvent = z.infer<typeof EngagementEventSchema>;

export const EngagementInputSchema = z
  .object({ source: EngagementSourceSchema, event: EngagementEventSchema })
  .strict();
export type EngagementInput = z.infer<typeof EngagementInputSchema>;

/** Inclusive UTC window ending today. Duplicate query values are invalid. */
export const EngagementQuerySchema = z
  .object({
    days: z
      .string()
      .regex(/^[1-9][0-9]?$/)
      .default('7')
      .transform(Number)
      .pipe(z.number().int().min(1).max(30)),
  })
  .strict();
export type EngagementQuery = z.infer<typeof EngagementQuerySchema>;

export const EngagementRowSchema = EngagementInputSchema.extend({
  date: z.string().date(),
  language: LanguageSchema,
  count: z.number().int().positive(),
});
export type EngagementRow = z.infer<typeof EngagementRowSchema>;
export const EngagementReportSchema = z.object({ data: z.array(EngagementRowSchema) });
export type EngagementReport = z.infer<typeof EngagementReportSchema>;
