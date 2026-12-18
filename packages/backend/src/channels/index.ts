import type { Env } from '../env';
import type { ActivityPubModule } from '../activitypub';
import type { UploadService } from '../services/uploadService';
import { mastodonChannel } from './mastodonChannel';
import { telegramChannels } from './telegramChannel';
import { facebookChannels } from './facebookChannel';
import { instagramChannels, instagramStoryChannels } from './instagramChannel';
import { threadsChannels } from './threadsChannel';
import { mentionChannel } from './mentionChannel';
import { indexNowChannel } from './indexNowChannel';
import type { PublishChannel } from './types';

/**
 * The paper's distribution channels: Mastodon (all editions, via ActivityPub),
 * one Telegram channel, one Facebook Page, one Instagram feed and one Threads account
 * per configured edition, GWJ's own Mention account (@gwj, English only) and
 * IndexNow (every edition, production only) — each self-disables when its own
 * credentials (or, for Mention, its stored OAuth grant) are absent. Add a destination (WhatsApp, another edition) by
 * extending this list or the relevant channel's own config — language
 * routing is the registry's, via each channel's `servesLanguage`.
 * `uploadService` is the same instance the admin API uploads article images
 * through — Instagram posts, Stories and Threads reuse it to store generated cards rather
 * than opening a second S3 client.
 */
export function buildChannels(
  env: Env,
  activityPub: ActivityPubModule,
  uploadService: UploadService,
): PublishChannel[] {
  return [
    mastodonChannel(activityPub),
    ...telegramChannels(env),
    ...facebookChannels(env),
    ...instagramChannels(env, uploadService),
    ...threadsChannels(env, uploadService),
    ...instagramStoryChannels(env, uploadService),
    mentionChannel(env),
    indexNowChannel(env),
  ];
}
