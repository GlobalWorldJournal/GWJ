import { metaProfilesFor } from '@gwj/shared-types';
import { z } from 'zod';
import type { PublishChannel } from './types';

export const INSTAGRAM_GRAPH = 'https://graph.facebook.com/v26.0';
export const INSTAGRAM_LOGIN_GRAPH = 'https://graph.instagram.com/v27.0';
export const THREADS_GRAPH = 'https://graph.threads.com/v1.0';
type MetaEdition = 'en' | 'es';
const READ_TIMEOUT_MS = 8_000;
const profile = z.object({ id: z.string().regex(/^[1-9]\d*$/), username: z.string().min(1) });
const linkedPage = z.object({ instagram_business_account: profile });
// Instagram Login returns the professional account in user_id. Its id field
// is app-scoped and must never be accepted as a substitute.
const instagramUser = z.object({ user_id: profile.shape.id, username: profile.shape.username });
const instagramMe = z
  .union([
    instagramUser.extend({ data: z.undefined() }),
    z
      .object({ data: z.tuple([instagramUser]), user_id: z.undefined(), username: z.undefined() })
      .transform(({ data }) => data[0]),
  ])
  .transform(({ user_id, username }) => ({ id: user_id, username }));

const checks = {
  instagram: {
    uri: `${INSTAGRAM_GRAPH}/me?fields=instagram_business_account%7Bid%2Cusername%7D`,
    schema: linkedPage.transform((data) => data.instagram_business_account),
  },
  'instagram-login': {
    uri: `${INSTAGRAM_LOGIN_GRAPH}/me?fields=user_id,username`,
    schema: instagramMe,
  },
  threads: { uri: `${THREADS_GRAPH}/me?fields=id,username`, schema: profile },
};

export type ConnectionState =
  | 'missing_credentials'
  | 'disabled'
  | 'wrong_account'
  | 'unverified'
  | 'verified';

/**
 * Verify the identity behind the actual grant, not a public username search.
 * Facebook's /me is the Page when using a Page token. Limit the result to a
 * status code: a failed authorization must never expose a token or an unrelated
 * profile to the dashboard or the delivery logs.
 */
export async function checkEditionProfile(
  platform: keyof typeof checks,
  account: { accountId: string; token: string } | undefined,
  edition: MetaEdition,
): Promise<ConnectionState> {
  if (!account) return 'missing_credentials';
  const { uri, schema } = checks[platform];
  try {
    const response = await fetch(uri, {
      method: 'GET',
      headers: { Authorization: `Bearer ${account.token}` },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      redirect: 'error',
    });
    if (!response.ok) return 'unverified';
    const data: unknown = await response.json();
    if (data && typeof data === 'object' && 'error' in data) return 'unverified';
    const actual = schema.parse(data);
    return actual.id === account.accountId &&
      actual.username.toLowerCase() === metaProfilesFor(edition).username
      ? 'verified'
      : 'wrong_account';
  } catch {
    return 'unverified';
  }
}

export async function metaProfileStatus(channels: readonly PublishChannel[]) {
  const check = (name: string) =>
    channels.find((c) => c.name === name)?.checkConnection?.() ?? 'disabled';
  const edition = async (language: MetaEdition) => {
    const [instagram, threads] = await Promise.all([
      check(`instagram:${language}`),
      check(`threads:${language}`),
    ]);
    return { instagram, threads };
  };
  // Keep top-level English results for clients from the previous release.
  const [en, es] = await Promise.all([edition('en'), edition('es')]);
  return { ...en, es };
}
