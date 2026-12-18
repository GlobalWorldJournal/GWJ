import { json, Router, type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { EngagementInputSchema } from '@gwj/shared-types';
import { isRecordId } from '../db/ids';
import { recordEngagement } from '../db/repositories/engagementRepository';
import { logger } from '../logger';
import { requireParam } from '../middleware/params';

const EVENT_WINDOW_MS = 15 * 60 * 1000;
const EVENT_MAX = 120;
const EVENT_MAX_BYTES = 256;
const AUTOMATED_CLIENT = /bot\b|crawler|spider|headlesschrome|facebookexternalhit|preview\b/i;

// The JSON parser's errors can include submitted content. Avoid passing those
// or database errors with bound parameters to the general request logger.
const collectorError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  const status = error && typeof error === 'object' && 'status' in error ? error.status : null;
  if (status === 400 || status === 413 || status === 415) {
    res.status(status).end();
    return;
  }
  logger.error('engagement collection failed');
  res.status(500).end();
};

/** Dedicated small JSON budget and rate limit, independent of reading the paper. */
export function createEngagementRouter(allowedOrigins: readonly string[]): Router {
  const router = Router();
  router.post(
    '/articles/:id/engagement',
    rateLimit({
      windowMs: EVENT_WINDOW_MS,
      limit: EVENT_MAX,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      // This endpoint is only for the reader app. CORS alone cannot prevent writes.
      if (allowedOrigins.length && !allowedOrigins.includes(req.get('Origin') ?? '')) {
        res.status(403).end();
        return;
      }
      if (
        req.get('DNT') === '1' ||
        req.get('Sec-GPC') === '1' ||
        AUTOMATED_CLIENT.test(req.get('User-Agent') ?? '') ||
        !isRecordId(requireParam(req, 'id'))
      ) {
        res.status(204).end();
        return;
      }
      next();
    },
    json({ limit: EVENT_MAX_BYTES, inflate: false }),
    async (req, res) => {
      const parsed = EngagementInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).end();
        return;
      }
      await recordEngagement(requireParam(req, 'id'), parsed.data);
      res.status(204).end();
    },
  );
  router.use(collectorError);
  return router;
}
