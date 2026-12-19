import { connectDb, disconnectDb } from '../db/client';
import { recentSocialDeliveries } from '../db/repositories/socialDeliveryRepository';
import { telegramStatus } from './telegramStatus';
import { loadEnv } from '../env';
import { createUploadService } from '../services/uploadService';
import { instagramChannels, instagramStoryChannels } from './instagramChannel';
import { metaProfileStatus } from './metaIdentity';
import { telegramChannels } from './telegramChannel';
import { threadsChannels } from './threadsChannel';

// For the private, read-only deployment check. Never print grants, handles,
// raw Graph responses, article text, environment variables or remote errors.
async function main() {
  const env = loadEnv();
  const upload = createUploadService(env);
  const channels = [
    ...instagramChannels(env, upload),
    ...instagramStoryChannels(env, upload),
    ...threadsChannels(env, upload),
    ...telegramChannels(env),
  ];
  const diagnostics = {};
  const [identities, telegram] = await Promise.all([
    metaProfileStatus(channels, diagnostics),
    telegramStatus(env),
  ]);
  const enabled = channels.filter((channel) => channel.isEnabled()).map((channel) => channel.name);
  const selection = (['en', 'es'] as const).map((language) => {
    const rules = env.SOCIAL_PUBLISHING_RULES?.[language];
    return {
      language,
      instagramTopics: rules?.instagram?.tags.length ?? 0,
      threadsTopics: rules?.threads?.tags.length ?? 0,
      stories: rules?.instagram?.stories === true,
      text: rules?.threads?.allowText === true,
    };
  });
  const status = {
    release: env.GWJ_RELEASE,
    identities,
    diagnostics,
    telegram,
    enabled,
    selection,
  };
  process.stdout.write(`Distribution status ${JSON.stringify(status)}\n`);
  // Never include raw outbox errors, media IDs or copy in the operator log.
  await connectDb(env.DATABASE_URL);
  try {
    const { data, corrections } = await recentSocialDeliveries(true);
    const latest: Record<string, string> = {};
    const counts: Record<string, number> = {};
    for (const delivery of data) {
      const channel = `${delivery.channel}:${delivery.language}`;
      const key = `${channel}:${delivery.status}`;
      counts[key] = (counts[key] ?? 0) + 1;
      if (delivery.confirmedAt && delivery.confirmedAt > (latest[channel] ?? '')) {
        latest[channel] = delivery.confirmedAt;
      }
    }
    const affected = corrections?.length ?? 0;
    process.stdout.write(`Recent Meta jobs ${JSON.stringify({ latest, counts, affected })}\n`);
  } finally {
    await disconnectDb();
  }
}

if (import.meta.main) {
  main().catch(() => {
    process.stderr.write(
      'Could not verify distribution status. Check the service configuration.\n',
    );
    process.exitCode = 1;
  });
}
