/**
 * Public distribution channels for The Global World Journal. The paper fans each
 * published article out to these (in addition to on-site): Mastodon/fediverse is
 * live; Telegram is the audience-follow channel (no email). WhatsApp is planned.
 * Single source of truth for the public handles/URLs used by the frontend CTAs
 * and the backend channel publishers.
 */
export const TELEGRAM_CHANNEL_HANDLE = '@GWJOfficial';
export const TELEGRAM_CHANNEL_URL = 'https://t.me/GWJOfficial';
/** Spanish edition's own Telegram channel — same bot as the English one, different chat. */
export const TELEGRAM_CHANNEL_HANDLE_ES = '@gwj_ES';
export const TELEGRAM_CHANNEL_URL_ES = 'https://t.me/gwj_ES';
/** The Telegram channel an edition's readers should follow: Spanish has its own, the rest share the main one. */
export function telegramChannelFor(language: string): { handle: string; url: string } {
  return language === 'es'
    ? { handle: TELEGRAM_CHANNEL_HANDLE_ES, url: TELEGRAM_CHANNEL_URL_ES }
    : { handle: TELEGRAM_CHANNEL_HANDLE, url: TELEGRAM_CHANNEL_URL };
}
/** The paper's profile on Mention. */
export const MENTION_HANDLE = '@gwj';
export const MENTION_PROFILE_URL = 'https://mention.org/@gwj';

/** Spanish has its own profiles. French readers share the English edition's links. */
export function metaProfilesFor(language: string) {
  const username = language === 'es' ? 'gwj_es' : 'globalworldjournal';
  return {
    instagram: `https://www.instagram.com/${username}/`,
    threads: `https://www.threads.com/@${username}`,
    username,
  } as const;
}

/** Main profile URLs for callers without an edition. */
export const { instagram: INSTAGRAM_PROFILE_URL, threads: THREADS_PROFILE_URL } =
  metaProfilesFor('en');

/** Conservative UTF-8 budget shared by the Threads worker and editor preview. */
export const THREADS_POST_BYTE_LIMIT = 500;

export type SocialSelection = {
  featured: number;
  heroImage?: { url: string } | null;
  tags?: readonly string[];
  firstPublishedAt?: string | Date | null;
  publishedAt?: string | Date | null;
};

/** Shared by the editor, the outbox planner and each photo channel before submission. */
export function isFeaturedWithPhoto(
  story: Pick<SocialSelection, 'featured' | 'heroImage'>,
): boolean {
  return story.featured > 0 && Boolean(story.heroImage?.url);
}

/**
 * Google's "preferred sources" page for the paper: a signed-in reader who ticks
 * the box sees more of our stories in Top Stories and the Discover feed.
 */
export const GOOGLE_PREFERRED_SOURCE_URL =
  'https://www.google.com/preferences/source?q=globalworldjournal.com';

/**
 * The paper's IndexNow key. Public by protocol design: search engines fetch it
 * from `https://<domain>/<key>.txt` (a file of that name in the frontend's
 * `public/`) to confirm the site owner is the one submitting URLs.
 */
export const INDEXNOW_KEY = '533cb13785854db187b7fabbbf7f7117';

/** The IndexNow endpoint; Bing, Yandex, Naver, Seznam and Yep share submissions. */
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
