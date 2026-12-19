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
  const identities = await metaProfileStatus(channels);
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
  const status = { release: env.GWJ_RELEASE, identities, enabled, selection };
  process.stdout.write(`Distribution status ${JSON.stringify(status)}\n`);
}

if (import.meta.main) {
  main().catch(() => {
    process.stderr.write(
      'Could not verify distribution status. Check the service configuration.\n',
    );
    process.exitCode = 1;
  });
}
