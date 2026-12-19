import {
  articlePublicUrl,
  THREADS_POST_BYTE_LIMIT,
  LanguageSchema,
  type Article,
  type Language,
} from '@gwj/shared-types';
import { z } from 'zod';
import { socialSelection } from './socialSelection';
import type { Env } from '../env';
import {
  publicCardUrl,
  renderArticleCard,
  SOCIAL_CARD_PREFIX,
} from '../services/articleCardService';
import type { UploadService } from '../services/uploadService';
import { DeliveryWait, type PublishChannel } from './types';
import { checkEditionProfile, THREADS_GRAPH } from './metaIdentity';

const GRAPH = THREADS_GRAPH;
const ALT_LIMIT = 1_000;
const MIN_CONTAINER_AGE_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const id = z.string().regex(/^[1-9]\d*$/);
const containerSchema = z.object({
  accountId: id,
  language: LanguageSchema,
  containerId: id,
  revision: z.string().min(1),
  submitted: z.boolean(),
  publishAfter: z.number().int().positive().optional(),
});
type Container = z.infer<typeof containerSchema>;
type Account = { accountId: string; token: string };
type CardStore = Pick<UploadService, 'storeImage'>;

function parseContainer(
  ref: Record<string, unknown>,
  account: Account,
  language: Language,
): Container {
  const result = containerSchema.safeParse(ref);
  if (
    !result.success ||
    result.data.accountId !== account.accountId ||
    result.data.language !== language
  ) {
    throw new Error('Threads delivery does not match this account, reconciliation required');
  }
  return result.data;
}

/** Threads counts emoji by UTF-8 bytes. Keep whole graphemes and a complete canonical URL. */
function fit(text: string, limit: number): string {
  if (Buffer.byteLength(text) <= limit) return text;
  let remaining = limit - Buffer.byteLength('…');
  let result = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    remaining -= Buffer.byteLength(segment);
    if (remaining < 0) break;
    result += segment;
  }
  return `${result.trimEnd()}…`;
}

// A single existing editorial topic. Never invent a trending topic or alter an
// invalid tag to make it pass. Leave any in-text topic to Threads itself.
export function threadsTopic(tags: readonly string[], text: string): string | undefined {
  if (/(?:^|\s)#\S/u.test(text)) return undefined;
  for (const tag of tags) {
    const clean = tag.trim().normalize('NFC').replace(/\s+/gu, ' ');
    if (
      clean.length <= 50 &&
      /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '\u2019-]*$/u.test(clean) &&
      /\p{L}/u.test(clean)
    )
      return clean;
  }
  return undefined;
}

function caption(article: Article, domain: string) {
  const url = `${articlePublicUrl(domain, article.language, article.slug)}?utm_source=threads`;
  if (/[?#@\\\s]/.test(domain)) throw new Error('Threads requires a public article domain');
  const budget = THREADS_POST_BYTE_LIMIT - Buffer.byteLength(`\n\n${url}`);
  if (budget < 4) throw new Error('Threads article URL exceeds post budget');
  const title = article.title.trim();
  const deck = article.deck?.trim();
  const full = deck && deck !== title ? `${title}\n\n${deck}` : title;
  const description = article.heroImage?.alt?.trim() || article.heroImage?.caption?.trim();
  const photo = description && description !== title ? description : '';
  const reserved = photo
    ? Math.min(Buffer.byteLength(photo), ALT_LIMIT / 2) + Buffer.byteLength(' — ')
    : 0;
  const text = [Buffer.byteLength(full) <= budget ? full : fit(title, budget), url].join('\n\n');
  const topic = threadsTopic(article.tags, text);
  return {
    text,
    ...(topic ? { topic_tag: topic } : {}),
    alt_text: fit([fit(title, ALT_LIMIT - reserved), photo].filter(Boolean).join(' — '), ALT_LIMIT),
  };
}

type Stage = 'create' | 'status' | 'publish' | 'delete';
const graphCode = z.number().int().nonnegative().max(2_147_483_647);

/** Errors end up in channel_jobs and logs. Keep credentials and remote messages out of both. */
async function graph(
  account: Account,
  stage: Stage,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  fields?: Record<string, string>,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(GRAPH + path, {
      method,
      headers: { Authorization: `Bearer ${account.token}` },
      body: fields ? new URLSearchParams(fields) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Threads ${stage}: network request failed`);
  }
  const data = z.record(z.unknown()).safeParse(await response.json().catch(() => null));
  if (response.ok && data.success && !data.data.error) return data.data;
  const error = z.record(z.unknown()).safeParse(data.success ? data.data.error : null);
  const details = [`Threads ${stage}: HTTP ${response.status}`];
  if (error.success) {
    for (const field of ['code', 'error_subcode']) {
      const parsed = graphCode.safeParse(error.data[field]);
      if (parsed.success) details.push(`${field}=${parsed.data}`);
    }
  }
  throw new Error(details.join(' '));
}

function responseId(data: Record<string, unknown>, stage: Stage): string {
  const parsed = id.safeParse(data.id);
  if (!parsed.success) throw new Error(`Threads ${stage}: no valid ID`);
  return parsed.data;
}

async function statusOf(account: Account, containerId: string): Promise<unknown> {
  const status = await graph(account, 'status', 'GET', `/${containerId}?fields=status`);
  if (status.id !== undefined && status.id !== containerId) {
    throw new Error('Threads status: different container');
  }
  return status.status;
}

async function publishContainer(account: Account, containerId: string): Promise<string> {
  const result = await graph(account, 'publish', 'POST', `/${account.accountId}/threads_publish`, {
    creation_id: containerId,
  });
  return responseId(result, 'publish');
}

/**
 * A previous POST may have succeeded even after a timeout. Meta documents that
 * only a PUBLISHED container can be replayed to retrieve the existing post ID.
 * https://developers.facebook.com/documentation/threads/troubleshooting
 */
async function recoverMediaId(account: Account, containerId: string): Promise<string> {
  if ((await statusOf(account, containerId)) !== 'PUBLISHED') {
    throw new Error('Threads publication unconfirmed, reconciliation required');
  }
  return publishContainer(account, containerId);
}

function threadsChannel(
  env: Env,
  language: Language,
  account: Account | undefined,
  upload: CardStore,
  render: typeof renderArticleCard,
): PublishChannel {
  const policy = socialSelection(env, language, 'threads');
  return {
    name: `threads:${language}`,
    platform: 'threads',
    usesCheckpoints: true,
    ...policy,
    servesLanguage: (edition) => edition === language,
    isEnabled: () => Boolean(account),
    checkConnection:
      language === 'en' || language === 'es'
        ? (report) =>
            (language === 'en' ? env.THREADS_ENABLED : env.THREADS_ENABLED_ES) === true
              ? checkEditionProfile('threads', account, language, report)
              : Promise.resolve('disabled')
        : undefined,
    // Threads offers no edit of an existing image post. Never repost on an article edit.
    async publish(article, { pending, checkpoint }) {
      if (!account || article.language !== language || article.status !== 'published') {
        if (pending) throw new Error('Threads delivery cannot resume under current configuration');
        return;
      }
      const { accountId } = account;
      let state = pending && parseContainer(pending, account, language);
      if (state?.submitted) {
        return { accountId, language, mediaId: await recoverMediaId(account, state.containerId) };
      }
      if (!policy.shouldPublish(article)) return;
      if (!checkpoint) throw new Error('Threads publishing requires a durable outbox');
      // An edited story can safely replace a container that was never submitted.
      if (!state || state.revision !== article.updatedAt) {
        const message = caption(article, env.FEDIVERSE_DOMAIN);
        const { alt_text: altText, ...copy } = message;
        const fields: Record<string, string> = { media_type: 'TEXT', ...copy };
        if (article.heroImage?.url) {
          try {
            const jpeg = await render(article, env.CDN_BASE_URL);
            const stored = await upload.storeImage(
              jpeg,
              'threads-card.jpg',
              'image/jpeg',
              SOCIAL_CARD_PREFIX,
            );
            fields.media_type = 'IMAGE';
            fields.is_carousel_item = 'false';
            fields.image_url = publicCardUrl(stored.url, env.CDN_BASE_URL);
            fields.alt_text = altText;
          } catch {
            throw new Error('Threads could not prepare the article card');
          }
        }
        const container = await graph(account, 'create', 'POST', `/${accountId}/threads`, fields);
        // Measure from the creation response, even if this batch started much earlier.
        const publishAfter = Date.now() + MIN_CONTAINER_AGE_MS;
        state = {
          accountId,
          language,
          containerId: responseId(container, 'create'),
          publishAfter,
          revision: article.updatedAt,
          submitted: false,
        };
        await checkpoint(state);
        return new DeliveryWait(new Date(publishAfter));
      }
      if (state.publishAfter !== undefined && Date.now() < state.publishAfter) {
        return new DeliveryWait(new Date(state.publishAfter));
      }
      // Probe once per outbox pass. Backoff gives Meta time without blocking other channels.
      const status = await statusOf(account, state.containerId);
      if (status !== 'FINISHED') throw new Error('Threads status: container not ready to publish');
      await checkpoint({ ...state, submitted: true });
      return { accountId, language, mediaId: await publishContainer(account, state.containerId) };
    },
    async retract(ref) {
      if (!account || account.accountId !== ref.accountId || ref.language !== language) {
        throw new Error('Threads withdrawal requires the original account');
      }
      let mediaId: string;
      if (ref._pendingDeliveryId !== undefined) {
        const state = parseContainer(ref, account, language);
        if (!state.submitted) return;
        mediaId = await recoverMediaId(account, state.containerId);
      } else {
        mediaId = responseId({ id: ref.mediaId }, 'delete');
      }
      const result = await graph(account, 'delete', 'DELETE', `/${mediaId}`);
      if (result.success !== true || result.deleted_id !== mediaId) {
        throw new Error('Threads delete: withdrawal unconfirmed');
      }
    },
  };
}

/** Independent opt-in per edition, including credentials. Never share a destination by mistake. */
export function threadsChannels(
  env: Env,
  upload: CardStore,
  render = renderArticleCard,
): PublishChannel[] {
  const editions = [
    ['en', env.THREADS_ENABLED, env.THREADS_USER_ID, env.THREADS_ACCESS_TOKEN],
    ['es', env.THREADS_ENABLED_ES, env.THREADS_USER_ID_ES, env.THREADS_ACCESS_TOKEN_ES],
    ['fr', env.THREADS_ENABLED_FR, env.THREADS_USER_ID_FR, env.THREADS_ACCESS_TOKEN_FR],
  ] as const;
  return editions.map(([language, enabled, accountId, token]) => {
    const shared = editions.some(
      ([other, active, user, grant]) =>
        other !== language && active && (user === accountId || grant === token),
    );
    const account =
      enabled === true &&
      !shared &&
      accountId &&
      id.safeParse(accountId).success &&
      token &&
      !/\s/.test(token)
        ? { accountId, token }
        : undefined;
    return threadsChannel(env, language, account, upload, render);
  });
}
