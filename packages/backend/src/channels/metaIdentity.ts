import { metaProfilesFor } from '@gwj/shared-types';
import { z } from 'zod';
import type { PublishChannel } from './types';

export const INSTAGRAM_GRAPH = 'https://graph.facebook.com/v26.0';
export const INSTAGRAM_UNIFIED_GRAPH = 'https://graph.facebook.com/v27.0';
export const THREADS_GRAPH = 'https://graph.threads.com/v1.0';
type MetaEdition = 'en' | 'es';
const READ_TIMEOUT_MS = 8_000;
const profile = z.object({ id: z.string().regex(/^[1-9]\d*$/), username: z.string().min(1) });
const linkedPage = z.object({ instagram_business_account: profile });
// Meta can return the portfolio's combined assignments even after separate
// consents. Cursors are normal on a complete list, pagination links are not.
const assignedInstagramAccounts = z
  .object({
    data: z.array(profile.strict()).min(1).max(2),
    paging: z
      .object({
        cursors: z
          .object({ before: z.string().optional(), after: z.string().optional() })
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

type Grant = { accountId: string; token: string; peerAccountId?: string };

function verifyAssignments(data: unknown, account: Grant, edition: MetaEdition): ConnectionState {
  const { data: profiles } = assignedInstagramAccounts.parse(data);
  const matches = (id: string, language: MetaEdition) =>
    profiles.some((p) => p.id === id && p.username === metaProfilesFor(language).username);
  if (profiles.length === 2) {
    const peer = account.peerAccountId;
    if (!peer || peer === account.accountId || !matches(peer, edition === 'en' ? 'es' : 'en')) {
      return 'unverified';
    }
  }
  return matches(account.accountId, edition) ? 'verified' : 'wrong_account';
}

const checks = {
  instagram: {
    uri: `${INSTAGRAM_GRAPH}/me?fields=instagram_business_account%7Bid%2Cusername%7D`,
    schema: linkedPage.transform((data) => data.instagram_business_account),
  },
  'instagram-unified': {
    uri: `${INSTAGRAM_UNIFIED_GRAPH}/me/assigned_instagram_accounts?fields=id,username`,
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
  account: Grant | undefined,
  edition: MetaEdition,
): Promise<ConnectionState> {
  if (!account) return 'missing_credentials';
  const { uri } = checks[platform];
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
    if (platform === 'instagram-unified') return verifyAssignments(data, account, edition);
    const actual = checks[platform].schema.parse(data);
    const handle = actual.username.toLowerCase();
    return actual.id === account.accountId && handle === metaProfilesFor(edition).username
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
