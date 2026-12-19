/** One approved feature that went live before Stories were enabled. The
 * ordinary worker owns all rendering, checkpoints and publishing. */
import { metaProfilesFor } from '@gwj/shared-types';
import { socialSelection } from './socialSelection';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/client';
import { RECORD_ID_PATTERN } from '../db/ids';
import {
  findArticleById,
  findArticleByIdForUpdate,
  rowToArticle,
} from '../db/repositories/articleRepository';
import { articleChannelPosts as posts } from '../db/schema/articleChannelPosts';
import { channelJobs as jobs } from '../db/schema/channelJobs';
import type { Env } from '../env';
import { channelPostFor } from './channelPosts';
import { instagramAccounts, STORY_LIFETIME_MS, storyFeedReceipt } from './instagramChannel';
import { checkEditionProfile, INSTAGRAM_UNIFIED_GRAPH } from './metaIdentity';

export const StoryInput = z
  .object({
    language: z.enum(['en', 'es']),
    articleId: z.string().regex(RECORD_ID_PATTERN),
    revision: z.string().datetime(),
    mode: z.enum(['inspect', 'queue']),
  })
  .strict();
const MIN_AGE_MS = 10 * 60_000;
const READ_TIMEOUT_MS = 10_000;
const storyList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^[1-9]\d*$/), permalink: z.string().optional() })),
  paging: z.object({ next: z.string().optional() }).optional(),
});

async function activeStories(accountId: string, token: string) {
  try {
    const response = await fetch(
      `${INSTAGRAM_UNIFIED_GRAPH}/${accountId}/stories?fields=id,permalink`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const raw: unknown = await response.json();
    if (!raw || typeof raw !== 'object' || 'error' in raw) return null;
    const page = storyList.parse(raw);
    return page.paging?.next === undefined ? page.data : null;
  } catch {
    return null;
  }
}

// Never echo Meta's raw responses, tracking parameters or pagination URLs.
function storyUrl(language: 'en' | 'es', permalink?: string) {
  const { instagram, username } = metaProfilesFor(language);
  const match = permalink?.match(
    /^https:\/\/(?:www\.)?instagram\.com\/stories\/([\w.]+)\/([1-9]\d*)\/?(?:[?#].*)?$/,
  );
  if (!match || match[1] !== username) return undefined;
  return new URL(`/stories/${username}/${match[2]}/`, instagram).href;
}

export async function storyLaunch(env: Env, input: z.infer<typeof StoryInput>, now = new Date()) {
  const { language, articleId, revision, mode } = StoryInput.parse(input);
  const channel = `instagram-story:${language}`;
  const row = await findArticleById(articleId);
  if (!row) return { outcome: 'article-ineligible' };
  const article = rowToArticle(row);
  const age = now.getTime() - Date.parse(article.firstPublishedAt ?? article.publishedAt ?? '');
  if (
    article.language !== language ||
    article.status !== 'published' ||
    article.updatedAt !== revision ||
    !socialSelection(env, language, 'instagram-story').shouldPublish(article) ||
    !Number.isFinite(age) ||
    age < MIN_AGE_MS ||
    age >= STORY_LIFETIME_MS
  )
    return { outcome: 'article-ineligible' };
  const account = instagramAccounts(env).find((entry) => entry.language === language)?.account;
  if (
    !account?.unifiedLogin ||
    (await checkEditionProfile('instagram-unified', account, language)) !== 'verified'
  )
    return { outcome: 'profile-unverified' };
  const receipt = await storyFeedReceipt(article, account);
  if (!receipt) return { outcome: 'feed-unavailable' };
  const stories = await activeStories(account.accountId, account.token);
  if (!stories) return { outcome: 'stories-unverified' };
  const active = stories.length;
  const saved = await channelPostFor(articleId, channel);
  if (saved) {
    const { ref } = saved;
    const story = stories.find((entry) => entry.id === ref.mediaId);
    if (
      story &&
      ref._pendingDeliveryId === undefined &&
      ref.story === true &&
      ref.unifiedLogin === true &&
      ref.accountId === account.accountId &&
      ref.language === language
    ) {
      return { outcome: 'live', active, url: storyUrl(language, story.permalink) };
    }
    return { outcome: 'existing', active };
  }

  // No locks across HTTP. Serialize concurrent launches with article changes
  // and re-check both history and the receipt even if the first worker finished.
  return getDb().transaction(async (tx) => {
    const current =
      mode === 'queue'
        ? await findArticleByIdForUpdate(tx, articleId)
        : await findArticleById(articleId, tx);
    if (current?.status !== 'published' || current.updatedAt.toISOString() !== revision)
      return { outcome: 'article-ineligible' };
    const [existingJob] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.articleId, articleId), eq(jobs.channel, channel)))
      .limit(1);
    const [existingPost] = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.articleId, articleId), eq(posts.channel, channel)))
      .limit(1);
    if (existingJob || existingPost) return { outcome: 'existing', active };
    if (active) return { outcome: 'check-stories', active };
    const [feed] = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.id, receipt.id), eq(posts.ref, receipt.ref)));
    if (!feed) return { outcome: 'feed-unavailable' };
    if (mode === 'inspect') return { outcome: 'eligible', active };
    // The full ten-minute publishing window has already elapsed.
    await tx.insert(jobs).values({ articleId, channel, action: 'publish', nextAttemptAt: now });
    return { outcome: 'queued', active };
  });
}
