import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import {
  LanguageSchema,
  NewsletterBriefingSchema,
  DEFAULT_LANGUAGE,
  NewsletterSubscribeInputSchema,
  NewsletterTokenInputSchema,
  type NewsletterConfirmResponse,
  type NewsletterStatusResponse,
  type NewsletterSubscribeInput,
  type NewsletterSubscribeResponse,
  type NewsletterTokenInput,
} from '@gwj/shared-types';
import { ServiceUnavailableError } from '../errors';
import { validate } from '../middleware/validate';
import { articleService } from '../services/articleService';
import { renderNewsletterPreview } from '../services/newsletterEmail';
import { newsletterStories } from '../services/newsletterIssue';
import type { NewsletterService } from '../services/newsletterService';

const RATE_WINDOW_MS = 15 * 60 * 1000;
/** Sign-ups per IP per window: each one can send an email. */
const SUBSCRIBE_MAX = 10;
const LINK_MAX = 60;
/** Whether sign-ups are open rarely changes; a short cache keeps the footer cheap. */
const STATUS_CACHE_CONTROL = 'public, max-age=300';

function limiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: RATE_WINDOW_MS,
    max,
    standardHeaders: true,
    legacyHeaders: false,
  });
}

/**
 * The public newsletter API: `/api/newsletter`. The signed token of a link comes in
 * the body (the reader's page) or in the query string (a mail client's one-click
 * unsubscribe POST, RFC 8058, whose body is a form and not ours to parse).
 */
export function createNewsletterRouter(
  service: NewsletterService,
  accepting: boolean,
  cdnBaseUrl: string,
): Router {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.set('Cache-Control', STATUS_CACHE_CONTROL);
    const body: NewsletterStatusResponse = { accepting };
    res.json(body);
  });

  // A public sample, never a subscriber's copy. No token, email, or new media writes.
  router.get('/preview', limiter(LINK_MAX), async (req, res, next) => {
    const briefing = NewsletterBriefingSchema.default('morning').safeParse(req.query.briefing);
    if (!briefing.success) {
      res.status(400).json({ error: 'Invalid briefing' });
      return;
    }
    const parsed = LanguageSchema.default(DEFAULT_LANGUAGE).safeParse(req.query.language);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid language' });
      return;
    }
    try {
      const language = parsed.data;
      const { domain } = service.config;
      const articles = await newsletterStories(
        articleService,
        language,
        cdnBaseUrl,
        new Date(),
        true,
      );
      const now = articles[0]?.publishedAt ? new Date(articles[0].publishedAt) : new Date();
      const preview = renderNewsletterPreview(
        { language, domain, articles, now, briefing: briefing.data },
        accepting,
      );
      res.set({
        'Cache-Control': STATUS_CACHE_CONTROL,
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src https://${domain} ${new URL(cdnBaseUrl).origin}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      });
      res.type('html').send(preview);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    // A dedicated path prevents an older server silently enrolling an
    // evening reader into its only supported schedule during rollout.
    ['/subscribe', '/subscribe/evening'],
    limiter(SUBSCRIBE_MAX),
    validate(NewsletterSubscribeInputSchema),
    async (req, res, next) => {
      try {
        if (!accepting) throw new ServiceUnavailableError('The newsletter is not available yet.');
        const input: NewsletterSubscribeInput = req.body;
        if (/\/evening\/?$/iu.test(req.path) && input.briefing !== 'evening') {
          res.status(400).json({ error: 'Missing evening opt-in' });
          return;
        }
        await service.subscribe(input);
        const body: NewsletterSubscribeResponse = { status: 'pending_confirmation' };
        res.status(202).json(body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/confirm',
    limiter(LINK_MAX),
    validate(NewsletterTokenInputSchema),
    async (req, res, next) => {
      try {
        const { token }: NewsletterTokenInput = req.body;
        const { language } = await service.confirm(token);
        const body: NewsletterConfirmResponse = { status: 'confirmed', language };
        res.json(body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/unsubscribe', limiter(LINK_MAX), async (req, res, next) => {
    try {
      const fromQuery = typeof req.query.token === 'string' ? req.query.token : undefined;
      const parsed = NewsletterTokenInputSchema.safeParse({ token: fromQuery ?? req.body?.token });
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
        return;
      }
      const { language } = await service.unsubscribe(parsed.data.token);
      const body: NewsletterConfirmResponse = { status: 'unsubscribed', language };
      res.json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
