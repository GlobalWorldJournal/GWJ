import { z } from 'zod';
import { newsroomPolicy } from './channels/newsroomPolicy';
import { socialPublishingRules } from './channels/socialSelection';
import { TELEGRAM_CHANNEL_HANDLE, TELEGRAM_CHANNEL_HANDLE_ES } from '@gwj/shared-types';

/**
 * Reject placeholder secret values. A secret set to `'-'` or empty string is a
 * deploy-time footgun (it silently overwrites real config), so we treat those as
 * "missing" rather than valid.
 */
const requiredSecret = (name: string) =>
  z
    .string()
    .min(1, `${name} is required`)
    .refine((v) => v !== '-', `${name} must not be the placeholder '-'`);

/**
 * An optional secret. Absent OR empty string is treated as "not provided"
 * (→ `undefined`), so a `.env` copied from `.env.example` with blank values boots
 * fine. When a NON-empty value is provided, the placeholder `'-'` is rejected.
 * Used for static AWS keys, which are only needed for local dev — in production
 * (ECS Fargate) the SDK uses the task role via the default credential chain.
 */
const optionalSecret = (name: string) =>
  z
    .string()
    .transform((v) => (v.length === 0 ? undefined : v))
    .refine((v) => v !== '-', `${name} must not be the placeholder '-'`)
    .optional();

/**
 * An optional secret that may sit in SSM as the Terraform placeholder `'-'` until
 * the real value is put there: empty OR `'-'` means "not configured" (the feature
 * stays off) rather than a boot failure, so applying the infra before the Stripe
 * keys exist cannot crash-loop the service.
 */
const optionalPlaceholderSecret = z
  .string()
  .transform((v) => (v.length === 0 || v === '-' ? undefined : v))
  .optional();

/** The value Terraform writes for a secret someone sets by hand in SSM (infra/ssm.tf). */
const OUT_OF_BAND_PLACEHOLDER = 'set-out-of-band';

/**
 * A channel credential that starts in SSM as Terraform's `set-out-of-band`
 * placeholder: that, empty or `'-'` means "not configured", so the channel
 * stays off. Read as a real value, the placeholder switched Facebook and
 * Instagram on and every post failed against `/set-out-of-band/photos`.
 */
const outOfBandSecret = z
  .string()
  .transform((v) => (v.length === 0 || v === '-' || v === OUT_OF_BAND_PLACEHOLDER ? undefined : v))
  .optional();

// Only an explicit "true" enables an edition. In particular, "false" is not truthy.
const explicitOptIn = z
  .string()
  .transform((v) => v === 'true')
  .optional();

const DEFAULT_PORT = 4000;

/** Default apex domain where the fediverse handles live (`@<user>@<domain>`). */
const DEFAULT_FEDIVERSE_DOMAIN = 'globalworldjournal.com';

/**
 * Parse the optional `FEDIVERSE_EDITION_USERNAMES` override: a JSON object mapping
 * a subset of language codes to usernames (e.g. `{"es":"noticias"}`). Empty/absent
 * → undefined (defaults apply). Usernames must be plain lowercase `[a-z0-9]` so the
 * handle `@<username>@<domain>` is valid. Throws (via Zod) on malformed input so a
 * bad config fails fast at boot rather than minting broken actor ids.
 */
const editionUsernamesOverride = z
  .string()
  .transform((v) => v.trim())
  .transform((v, ctx) => {
    if (v.length === 0) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(v);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'must be valid JSON' });
      return z.NEVER;
    }
    const result = z.record(z.string(), z.string().regex(/^[a-z0-9]+$/)).safeParse(parsed);
    if (!result.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'must map language codes to plain lowercase [a-z0-9] usernames',
      });
      return z.NEVER;
    }
    return result.data;
  })
  .optional();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  // PostgreSQL connection string (logical database `gwj` on the shared RDS
  // instance in production; `?sslmode=require` there).
  DATABASE_URL: requiredSecret('DATABASE_URL').refine(
    (v) => /^postgres(ql)?:\/\//.test(v),
    'DATABASE_URL must be a postgres:// or postgresql:// URL',
  ),
  JWT_SECRET: requiredSecret('JWT_SECRET'),
  ADMIN_USERNAME: requiredSecret('ADMIN_USERNAME'),
  ADMIN_PASSWORD: requiredSecret('ADMIN_PASSWORD'),
  AWS_REGION: requiredSecret('AWS_REGION'),
  AWS_ACCESS_KEY_ID: optionalSecret('AWS_ACCESS_KEY_ID'),
  AWS_SECRET_ACCESS_KEY: optionalSecret('AWS_SECRET_ACCESS_KEY'),
  S3_BUCKET: requiredSecret('S3_BUCKET'),
  CDN_BASE_URL: requiredSecret('CDN_BASE_URL').refine(
    (v) => /^https?:\/\//.test(v),
    'CDN_BASE_URL must be an absolute http(s) URL',
  ),
  CORS_ORIGINS: z.string().default(''),
  // How many reverse proxies sit in front of the app and append to
  // X-Forwarded-For. Production: 1 (the ALB — api.* is DNS-only, not proxied
  // through Cloudflare). Without it `req.ip` is the ALB's address, so every
  // reader shares ONE rate-limit bucket and anyone can lock the admin out of login.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  // The git SHA of the running release, stamped into the task definition by the
  // deploy (absent locally). Reported by /healthz.
  GWJ_RELEASE: z.string().min(1).optional(),

  // --- ActivityPub / fediverse federation ---
  // The handles live on the APEX domain (`@news@globalworldjournal.com`), so every
  // AP `id`/URL is generated from this value — NEVER from the request host (this
  // backend runs at api.globalworldjournal.com but the apex proxies AP paths here).
  FEDIVERSE_DOMAIN: z
    .string()
    .default(DEFAULT_FEDIVERSE_DOMAIN)
    .transform((v) =>
      v
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, ''),
    )
    .refine((v) => v.length > 0, 'FEDIVERSE_DOMAIN must not be empty')
    .refine((v) => !v.includes('/'), 'FEDIVERSE_DOMAIN must be a bare domain (no path)'),
  // Optional per-edition username override (JSON map). Absent → canonical defaults
  // (en→news, es→noticias, fr→actualites). Writers are derived from the roster.
  FEDIVERSE_EDITION_USERNAMES: editionUsernamesOverride,

  // --- Telegram distribution channel ---
  // The bot token authorizes posting to the channel. OPTIONAL: when absent (or
  // empty), the Telegram channel is disabled and publishing is a safe no-op — the
  // backend boots fine without it. A NON-empty placeholder `'-'` is rejected.
  TELEGRAM_BOT_TOKEN: outOfBandSecret,
  // Target channel for posts. Defaults to the canonical public handle
  // (`@GWJOfficial`); override for a different channel/numeric chat id.
  TELEGRAM_CHANNEL: z
    .string()
    .transform((v) => v.trim())
    .transform((v) => (v.length === 0 ? TELEGRAM_CHANNEL_HANDLE : v))
    .default(TELEGRAM_CHANNEL_HANDLE),
  // Spanish edition's channel. Same bot/token as the English one (TELEGRAM_BOT_TOKEN) —
  // one bot, added as admin to both channels — rather than a second bot to manage.
  TELEGRAM_CHANNEL_ES: z
    .string()
    .transform((v) => v.trim())
    .transform((v) => (v.length === 0 ? TELEGRAM_CHANNEL_HANDLE_ES : v))
    .default(TELEGRAM_CHANNEL_HANDLE_ES),

  // --- Facebook distribution channels ---
  // Unlike Telegram's one bot across channels, a Facebook Page Access Token is
  // tied to a single Page — each edition needs its own id + token pair. Both
  // OPTIONAL per edition: absent/empty disables that edition's channel, same
  // "boots fine without it" rule as Telegram.
  FACEBOOK_PAGE_ID: outOfBandSecret,
  FACEBOOK_PAGE_TOKEN: outOfBandSecret,
  FACEBOOK_PAGE_ID_ES: outOfBandSecret,
  FACEBOOK_PAGE_TOKEN_ES: outOfBandSecret,

  // Local selection uses featured photos. Managed releases supply a policy in loadEnv.
  SOCIAL_PUBLISHING_RULES: socialPublishingRules,

  // --- Instagram distribution channels ---
  // Unified Login takes precedence over Page grants, per edition.
  INSTAGRAM_ACCESS_TOKEN: outOfBandSecret,
  INSTAGRAM_ACCESS_TOKEN_ES: outOfBandSecret,
  // Dedicated Page grants let each Instagram account work independently
  // without enabling the separate Facebook publisher.
  INSTAGRAM_PAGE_TOKEN: outOfBandSecret,
  INSTAGRAM_PAGE_TOKEN_ES: outOfBandSecret,
  INSTAGRAM_ACCOUNT_ID: outOfBandSecret,
  INSTAGRAM_ACCOUNT_ID_ES: outOfBandSecret,
  INSTAGRAM_ACCOUNT_ID_FR: outOfBandSecret,
  FACEBOOK_PAGE_TOKEN_FR: outOfBandSecret,
  INSTAGRAM_DELETE_USER_TOKEN: outOfBandSecret,
  INSTAGRAM_DELETE_USER_TOKEN_ES: outOfBandSecret,
  INSTAGRAM_DELETE_USER_TOKEN_FR: outOfBandSecret,

  // Independent Threads grants. Never borrow a linked Page's or another edition's token.
  THREADS_ENABLED: explicitOptIn,
  THREADS_USER_ID: outOfBandSecret,
  THREADS_ACCESS_TOKEN: outOfBandSecret,
  THREADS_ENABLED_ES: explicitOptIn,
  THREADS_USER_ID_ES: outOfBandSecret,
  THREADS_ACCESS_TOKEN_ES: outOfBandSecret,
  THREADS_ENABLED_FR: explicitOptIn,
  THREADS_USER_ID_FR: outOfBandSecret,
  THREADS_ACCESS_TOKEN_FR: outOfBandSecret,

  // --- Mention distribution channel ---
  // Unlike the static tokens above, Mention's own grant (an MCP OAuth
  // authorization-code flow, PKCE, single-use rotating refresh token) is minted
  // by an admin visiting `/api/admin/mention/connect` and approving as @gwj, then
  // stored (sealed) in the `mention_oauth` table — there is no static secret to
  // put in env for the grant itself. OPTIONAL: when the seal key is absent, or no
  // grant has been stored yet, the channel is disabled and publishing is a safe
  // no-op, same "boots fine without it" rule as every other channel.
  MENTION_OAUTH_SEAL_KEY: optionalSecret('MENTION_OAUTH_SEAL_KEY'),
  // Where this backend itself is reachable — the OAuth redirect_uri registered
  // on every `/connect` is `${this}/api/mention/callback`, so it must be this
  // backend's own real public origin, not the apex site's.
  MENTION_REDIRECT_BASE_URL: z.string().default('https://api.globalworldjournal.com'),

  // Turns on the email newsletter in production: sign-ups are taken and the
  // briefing is sent through SES. Off until the SES identity is verified and
  // out of the sandbox (docs/INFRA.md), so readers never see a form that errors.
  NEWSLETTER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // This backend's public origin, for links that mail clients call directly
  // (the newsletter's one-click unsubscribe endpoint).
  API_BASE_URL: z
    .string()
    .transform((v) => v.trim().replace(/\/+$/, ''))
    .default('https://api.globalworldjournal.com'),

  // --- Self-serve advertising (Stripe Checkout) ---
  // OPTIONAL: while either Stripe secret is unset the booking endpoint answers
  // 503 'Payments are not configured' and the rest of the app boots normally.
  STRIPE_SECRET_KEY: optionalPlaceholderSecret,
  STRIPE_WEBHOOK_SECRET: optionalPlaceholderSecret,
  // The public reader site, for Checkout's success/cancel return URLs. Absent →
  // the apex domain (`https://${FEDIVERSE_DOMAIN}`).
  PUBLIC_SITE_URL: z
    .string()
    .transform((v) => v.trim().replace(/\/+$/, ''))
    .refine((v) => v.length === 0 || /^https?:\/\//.test(v), 'PUBLIC_SITE_URL must be http(s)')
    .transform((v) => (v.length === 0 ? undefined : v))
    .optional(),
});

/**
 * Cross-field rules. In production an empty CORS allowlist is a misconfiguration
 * (it would otherwise mean "no browser origin may call the API"), so fail at boot
 * rather than serve a site whose own pages are refused.
 */
const RefinedEnvSchema = EnvSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' && parseCorsOrigins(env.CORS_ORIGINS).length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CORS_ORIGINS'],
      message: 'CORS_ORIGINS must list at least one origin in production',
    });
  }
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

/**
 * Parse and validate environment configuration.
 *
 * Lazy by design: configuration is read on first call (typically at bootstrap),
 * not at import time, so tests can inject `process.env` before invoking it.
 * `.env` files are loaded into `process.env` by Bun itself before any code runs.
 * Throws with a readable message listing every missing/invalid variable.
 */
export function loadEnv(): Env {
  if (cached) return cached;
  // Only the release-stamped ECS service gets the newsroom policy. Never
  // override explicit operator settings, including blank and disabled ones.
  const deployed =
    process.env.NODE_ENV === 'production' && /^[a-f0-9]{40}$/.test(process.env.GWJ_RELEASE ?? '');
  const input =
    deployed && process.env.SOCIAL_PUBLISHING_RULES === undefined
      ? { ...process.env, SOCIAL_PUBLISHING_RULES: newsroomPolicy }
      : process.env;
  const parsed = RefinedEnvSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Reset the cached env. Test-only helper for re-evaluating after mutating process.env. */
export function resetEnvCache(): void {
  cached = null;
}

/** Parse the CORS_ORIGINS comma-separated allowlist into a trimmed, non-empty array. */
export function parseCorsOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}
