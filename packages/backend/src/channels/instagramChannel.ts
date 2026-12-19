import { LanguageSchema, type Article, type Language } from '@gwj/shared-types';
import { z } from 'zod';
import { socialSelection } from './socialSelection';
import { instagramFeed } from '../db/repositories/instagramFeedRepository';
import type { Env } from '../env';
import {
  publicCardUrl,
  renderArticleCard,
  SOCIAL_CARD_PREFIX,
} from '../services/articleCardService';
import { renderArticleStory } from '../services/articleStoryService';
import type { UploadService } from '../services/uploadService';
import { channelPostFor } from './channelPosts';
import type { PublishChannel } from './types';
import { checkEditionProfile, INSTAGRAM_GRAPH, INSTAGRAM_UNIFIED_GRAPH } from './metaIdentity';

const INSTAGRAM_TIMEOUT_MS = 10_000;
const CAPTION_LIMIT = 2_200;
const ALT_TEXT_LIMIT = 1_000;
export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

type Account = {
  accountId: string;
  peerAccountId?: string;
  token: string;
  unifiedLogin: boolean;
  deleteGrant?: string;
};
type CardStore = Pick<UploadService, 'storeImage'>;
type RenderImage = (article: Article, cdnBaseUrl: string) => Promise<Buffer>;
type Destination = 'feed' | 'story';
const graphId = z.string().regex(/^[1-9]\d*$/);
const containerSchema = z.object({
  accountId: graphId,
  language: LanguageSchema,
  unifiedLogin: z.literal(true).optional(),
  story: z.literal(true).optional(),
  containerId: graphId,
  revision: z.string().min(1),
  submitted: z.boolean(),
});

export class InstagramError extends Error {
  constructor(
    readonly method: string,
    message: string,
  ) {
    super(`instagram ${method}: ${message}`);
    this.name = 'InstagramError';
  }
}

function parseContainer(
  ref: Record<string, unknown>,
  account: Account,
  language: Language,
  destination: Destination,
) {
  const result = containerSchema.safeParse(ref);
  if (
    !result.success ||
    result.data.accountId !== account.accountId ||
    (result.data.unifiedLogin === true) !== account.unifiedLogin ||
    (result.data.story === true) !== (destination === 'story') ||
    result.data.language !== language
  ) {
    throw new InstagramError('container', 'delivery does not match this account and edition');
  }
  return result.data;
}

/** A Story points readers to the profile link. Wait for that article to actually
 * be visible there, under a confirmed feed delivery to the same account. */
export async function storyFeedReceipt(article: Article, account: Account) {
  const { language } = article;
  const post = await channelPostFor(article.id, `instagram:${language}`);
  if (
    !post ||
    post.ref._pendingDeliveryId !== undefined ||
    post.ref.accountId !== account.accountId ||
    post.ref.language !== language ||
    post.ref.unifiedLogin !== true ||
    post.ref.story !== undefined ||
    !graphId.safeParse(post.ref.mediaId).success ||
    !(await instagramFeed(language)).data.some((item) => item.slug === article.slug)
  ) {
    return null;
  }
  return post;
}

function fit(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let result = '';
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (result.length + segment.length >= limit) break;
    result += segment;
  }
  return `${result.trimEnd()}…`;
}

function comparable(text: string): string {
  return text
    .normalize()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[.!?…]+$/u, '')
    .trim();
}

// Profile links open the edition's Instagram feed. Article URLs in captions
// are plain text on the journal's accounts.
const profilePrompt = {
  en: 'Read the full story at the link in our bio.',
  es: 'Lee la noticia completa en el enlace de la bio.',
  fr: 'Retrouvez l’article complet via le lien en bio.',
} as const satisfies Record<Language, string>;

function cardText(article: Article) {
  const suffix = `\n\n${profilePrompt[article.language]}`;
  const budget = CAPTION_LIMIT - suffix.length;

  const title = article.title.trim();
  const deck = article.deck?.trim();
  const headline = comparable(title);
  const copy = deck && comparable(deck) !== headline ? `${title}\n\n${deck}` : title;
  const description = [article.heroImage?.alt?.trim(), article.heroImage?.caption?.trim()].find(
    (photo) => photo && comparable(photo) !== headline,
  );
  const labels = {
    en: ['Headline “', '”.'],
    es: ['Titular «', '».'],
    fr: ['Titre «\u202f', '\u202f».'],
  } as const satisfies Record<Language, readonly [string, string]>;
  const [label, end] = labels[article.language];
  const reserved = description ? Math.min(description.length, ALT_TEXT_LIMIT / 2) + 1 : 0;
  const heading = label + fit(title, ALT_TEXT_LIMIT - label.length - end.length - reserved) + end;
  return {
    caption: fit(copy, budget) + suffix,
    alt_text: fit([heading, description].filter(Boolean).join(' '), ALT_TEXT_LIMIT),
  };
}

/** Only fixed operation names and numeric error codes can reach the outbox or logs. */
async function callGraph(
  account: Account,
  operation: 'media' | 'media_publish' | 'status' | 'retract',
  id: string,
  fields?: Record<string, string>,
): Promise<Record<string, unknown>> {
  const method = operation === 'status' ? 'GET' : operation === 'retract' ? 'DELETE' : 'POST';
  const suffix =
    operation === 'status' ? '?fields=status_code' : operation === 'retract' ? '' : `/${operation}`;
  let response: Response;
  try {
    const base = account.unifiedLogin ? INSTAGRAM_UNIFIED_GRAPH : INSTAGRAM_GRAPH;
    response = await fetch(`${base}/${id}${suffix}`, {
      method,
      headers: { Authorization: `Bearer ${account.token}` },
      body: fields ? new URLSearchParams(fields) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(INSTAGRAM_TIMEOUT_MS),
    });
  } catch {
    throw new InstagramError(operation, 'network request failed');
  }
  const result = z.record(z.unknown()).safeParse(await response.json().catch(() => null));
  if (response.ok && result.success && !result.data.error) return result.data;
  const error = z.object({ code: z.number().int() }).safeParse(result.data?.error);
  const detail = error.success ? `, Graph code ${error.data.code}` : '';
  throw new InstagramError(operation, `invalid response, HTTP ${response.status}${detail}`);
}

function responseId(data: Record<string, unknown>, operation: string): string {
  const id = graphId.safeParse(data.id);
  if (!id.success) throw new InstagramError(operation, 'no valid ID in the reply');
  return id.data;
}

function buildInstagramChannel(
  env: Env,
  language: Language,
  account: Account | undefined,
  upload: CardStore,
  render: RenderImage,
  destination: Destination,
): PublishChannel {
  const isStory = destination === 'story';
  const policy = socialSelection(env, language, isStory ? 'instagram-story' : 'instagram');
  return {
    name: isStory ? `instagram-story:${language}` : `instagram:${language}`,
    platform: 'instagram',
    usesCheckpoints: true,
    ...policy,
    servesLanguage: (lang) => lang === language,
    isEnabled: () => Boolean(account),
    checkConnection:
      language === 'en' || language === 'es'
        ? (report) =>
            checkEditionProfile(
              account?.unifiedLogin ? 'instagram-unified' : 'instagram',
              account,
              language,
              report,
            )
        : undefined,
    async publish(article, { pending, checkpoint }) {
      if (!account || article.language !== language || article.status !== 'published') {
        if (pending) throw new InstagramError('container', 'cannot resume this delivery');
        return;
      }
      const { accountId } = account;
      // Keep legacy Page references backward-compatible. A container created
      // through one login must never be resumed using the other login type.
      const identity = {
        accountId,
        language,
        ...(account.unifiedLogin ? { unifiedLogin: true as const } : {}),
        ...(isStory ? { story: true as const } : {}),
      };
      let state = pending && parseContainer(pending, account, language, destination);
      // A timeout may follow a successful POST. IG does not expose the published ID
      // on its container, so never replay an ambiguous request or create a second post.
      if (state?.submitted) {
        throw new InstagramError(
          'media_publish',
          'publication unconfirmed, reconciliation required',
        );
      }
      if (!policy.shouldPublish(article)) return;
      if (!checkpoint) throw new InstagramError('media', 'publishing requires a durable outbox');
      if (isStory) {
        // Do not turn archive republications or a stale backlog into today's Stories.
        const first = article.firstPublishedAt ?? article.publishedAt;
        const age = first ? Date.now() - Date.parse(first) : Number.NaN;
        if (!Number.isFinite(age) || age < 0 || age >= STORY_LIFETIME_MS) return;
        if (!(await storyFeedReceipt(article, account))) {
          throw new InstagramError('story', 'article not available in the profile feed');
        }
      }
      if (!state || state.revision !== article.updatedAt) {
        let imageUrl: string;
        try {
          const card = await render(article, env.CDN_BASE_URL);
          const stored = await upload.storeImage(
            card,
            isStory ? 'instagram-story.jpg' : 'instagram-card.jpg',
            'image/jpeg',
            SOCIAL_CARD_PREFIX,
          );
          imageUrl = publicCardUrl(stored.url, env.CDN_BASE_URL);
        } catch {
          throw new InstagramError('social-card', 'could not prepare the article card');
        }
        const container = await callGraph(account, 'media', accountId, {
          image_url: imageUrl,
          // Captions, alt text and link stickers aren't Story upload fields.
          ...(isStory ? { media_type: 'STORIES' } : cardText(article)),
        });
        state = {
          ...identity,
          containerId: responseId(container, 'media'),
          revision: article.updatedAt,
          submitted: false,
        };
        await checkpoint(state);
      }

      // Poll once per outbox attempt. Backoff leaves time for Meta to fetch the card
      // without holding up the rest of the outbox or uploading another copy.
      const status = await callGraph(account, 'status', state.containerId);
      if (status.id !== undefined && status.id !== state.containerId) {
        throw new InstagramError('status', 'unexpected container ID');
      }
      if (status.status_code !== 'FINISHED') {
        const code = z
          .enum(['IN_PROGRESS', 'ERROR', 'EXPIRED', 'PUBLISHED'])
          .safeParse(status.status_code);
        throw new InstagramError(
          'status',
          `cannot publish container in state ${code.data ?? 'UNKNOWN'}`,
        );
      }
      await checkpoint({ ...state, submitted: true });
      const published = await callGraph(account, 'media_publish', accountId, {
        creation_id: state.containerId,
      });
      return {
        ...identity,
        mediaId: responseId(published, 'media_publish'),
        ...(isStory ? { publishedAt: new Date().toISOString() } : {}),
      };
    },
    async retract(ref) {
      // Existing posts recorded before checkpoints only have a mediaId.
      if (
        !account ||
        (ref.story === true) !== isStory ||
        (ref.accountId !== undefined && ref.accountId !== account.accountId) ||
        (ref.language !== undefined && ref.language !== language)
      ) {
        throw new InstagramError('retract', 'withdrawal requires the original account and edition');
      }
      if (ref._pendingDeliveryId !== undefined) {
        const state = parseContainer(ref, account, language, destination);
        if (!state.submitted) return;
        throw new InstagramError('retract', 'missing published ID, reconciliation required');
      }
      const mediaId = responseId({ id: ref.mediaId }, 'retract');
      // Live Stories use Unified Login, so removal still requires manual action.
      // An already expired Story needs no remote operation.
      if (
        isStory &&
        typeof ref.publishedAt === 'string' &&
        Date.now() - Date.parse(ref.publishedAt) >= STORY_LIFETIME_MS
      ) {
        return;
      }
      // Meta supports media deletion only via Facebook Login. Preserve the
      // delivery for manual reconciliation even if the configured login changes.
      if (account.unifiedLogin || ref.unifiedLogin !== undefined) {
        throw new InstagramError('retract', 'Unified Login requires manual withdrawal');
      }
      // Facebook Login requires a User grant with instagram_manage_contents for DELETE.
      const token = account.deleteGrant;
      if (!token || /\s/.test(token) || token === account.token) {
        throw new InstagramError('retract', 'a Facebook User grant is required for withdrawal');
      }
      const result = await callGraph({ ...account, token }, 'retract', mediaId);
      if (result.success !== true || result.deleted_id !== mediaId) {
        throw new InstagramError('retract', 'withdrawal unconfirmed');
      }
    },
  };
}

export function instagramAccounts(env: Env) {
  const editions = [
    [
      'en',
      env.INSTAGRAM_ACCOUNT_ID,
      env.INSTAGRAM_ACCESS_TOKEN ?? env.INSTAGRAM_PAGE_TOKEN ?? env.FACEBOOK_PAGE_TOKEN,
      env.INSTAGRAM_DELETE_USER_TOKEN,
      env.INSTAGRAM_ACCESS_TOKEN !== undefined,
    ],
    [
      'es',
      env.INSTAGRAM_ACCOUNT_ID_ES,
      env.INSTAGRAM_ACCESS_TOKEN_ES ?? env.INSTAGRAM_PAGE_TOKEN_ES ?? env.FACEBOOK_PAGE_TOKEN_ES,
      env.INSTAGRAM_DELETE_USER_TOKEN_ES,
      env.INSTAGRAM_ACCESS_TOKEN_ES !== undefined,
    ],
    [
      'fr',
      env.INSTAGRAM_ACCOUNT_ID_FR,
      env.FACEBOOK_PAGE_TOKEN_FR,
      env.INSTAGRAM_DELETE_USER_TOKEN_FR,
      false,
    ],
  ] as const;
  return editions.map(([language, accountId, token, deleteGrant, unifiedLogin]) => {
    // Only a second explicitly configured Unified Login grant can explain
    // another assignment. Page credentials never extend this allowlist.
    const peerAccountId = unifiedLogin
      ? editions.find(
          ([other, id, grant, , unified]) =>
            other !== language && unified && id && grant && !/\s/.test(grant),
        )?.[1]
      : undefined;
    const shared = editions.some(
      ([other, id, grant]) =>
        other !== language && id && grant && (id === accountId || grant === token),
    );
    const account =
      !shared && accountId && graphId.safeParse(accountId).success && token && !/\s/.test(token)
        ? {
            accountId,
            peerAccountId,
            token,
            unifiedLogin,
            deleteGrant: unifiedLogin ? undefined : deleteGrant,
          }
        : undefined;
    return { language, account };
  });
}

export function instagramChannels(
  env: Env,
  upload: CardStore,
  render = renderArticleCard,
): PublishChannel[] {
  return instagramAccounts(env).map(({ language, account }) =>
    buildInstagramChannel(env, language, account, upload, render, 'feed'),
  );
}

/** Separate outbox jobs, checkpoints and media IDs. Only the EN and ES newsroom
 * profiles with their own verified Unified Login grants may publish Stories. */
export function instagramStoryChannels(
  env: Env,
  upload: CardStore,
  render: RenderImage = renderArticleStory,
): PublishChannel[] {
  return instagramAccounts(env)
    .filter(({ language }) => language === 'en' || language === 'es')
    .map(({ language, account }) =>
      buildInstagramChannel(
        env,
        language,
        account?.unifiedLogin ? account : undefined,
        upload,
        render,
        'story',
      ),
    );
}
