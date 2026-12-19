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

// Only the private one-shot collects diagnostic codes. Do not pass upstream
// messages, headers, identifiers, request URLs, or credentials through it.
const errorNumber = z.number().int().min(0).max(2_147_483_647).optional();
const graphFailure = z.object({
  error: z.object({ code: errorNumber, error_subcode: errorNumber }),
});
type CheckFailure = {
  reason: 'provider' | 'unexpected_json' | 'profile_schema' | 'assignments' | 'timeout' | 'network';
  status?: number;
  code?: number;
  subcode?: number;
};
export type ConnectionReport = (failure: CheckFailure) => void;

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
  report?: ConnectionReport,
): Promise<ConnectionState> {
  if (!account) return 'missing_credentials';
  const { uri } = checks[platform];
  let status: number | undefined;
  const reject = (failure: CheckFailure): ConnectionState => {
    report?.(failure);
    return 'unverified';
  };
  try {
    const response = await fetch(uri, {
      method: 'GET',
      headers: { Authorization: `Bearer ${account.token}` },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      redirect: 'error',
    });
    status = response.status;
    if (!response.ok && !report) return 'unverified';
    const data: unknown = await response.json();
    if (!response.ok || (data && typeof data === 'object' && 'error' in data)) {
      const error = graphFailure.safeParse(data).data?.error;
      return reject({
        reason: 'provider',
        status,
        code: error?.code,
        subcode: error?.error_subcode,
      });
    }
    if (platform === 'instagram-unified') {
      const result = verifyAssignments(data, account, edition);
      return result === 'unverified' ? reject({ reason: 'assignments', status }) : result;
    }
    const actual = checks[platform].schema.parse(data);
    const handle = actual.username.toLowerCase();
    return actual.id === account.accountId && handle === metaProfilesFor(edition).username
      ? 'verified'
      : 'wrong_account';
  } catch (error) {
    if (error instanceof z.ZodError) return reject({ reason: 'profile_schema', status });
    if (error instanceof SyntaxError) return reject({ reason: 'unexpected_json', status });
    const timeout =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return reject({ reason: timeout ? 'timeout' : 'network', status });
  }
}

export async function metaProfileStatus(
  channels: readonly PublishChannel[],
  diagnostics?: Record<string, CheckFailure>,
) {
  const check = (name: string) => {
    const report: ConnectionReport | undefined = diagnostics
      ? (failure) => {
          diagnostics[name] = failure;
        }
      : undefined;
    return channels.find((c) => c.name === name)?.checkConnection?.(report) ?? 'disabled';
  };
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
