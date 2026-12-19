import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { Env } from '../../env';
import { checkEditionProfile, metaProfileStatus } from '../metaIdentity';
import { instagramChannels } from '../instagramChannel';
import { facebookChannels } from '../facebookChannel';
import { threadsChannels } from '../threadsChannel';

let graph: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>;
const grant = { accountId: '123', token: 'mock-ig' };
const profile = { id: grant.accountId, username: 'globalworldjournal' };

beforeEach(() => {
  graph = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});
afterEach(() => graph.mockRestore());

describe('edition account verification', () => {
  it('requires one exact Instagram assignment when no other edition is configured', async () => {
    // Cursors without links are normal even when the list fits on one page.
    const paging = { cursors: { before: 'a', after: 'b' } };
    for (const [data, expected] of [
      [{ data: [profile], paging }, 'verified'],
      [{ data: [{ ...profile, id: '987' }] }, 'wrong_account'],
      [{ data: [{ ...profile, username: 'gwj_es' }] }, 'wrong_account'],
      [{ data: [{ ...profile, username: 'GlobalWorldJournal' }] }, 'wrong_account'],
      [profile, 'unverified'],
      [{ instagram_business_account: profile }, 'unverified'],
      [{ data: [] }, 'unverified'],
      [{ data: [profile, profile] }, 'unverified'],
      [{ data: [profile, { id: '987', username: 'gwj_es' }] }, 'unverified'],
      [{ data: [profile], paging: { ...paging, next: 'more' } }, 'unverified'],
      [{ data: [profile], paging: { previous: 'more' } }, 'unverified'],
      [{ data: [profile], paging: null }, 'unverified'],
      [{ data: [profile], id: grant.accountId }, 'unverified'],
      [{ data: [profile], error: { message: grant.token } }, 'unverified'],
    ] as const) {
      graph.mockResolvedValueOnce(Response.json(data));
      expect(await checkEditionProfile('instagram-unified', grant, 'en')).toBe(expected);
    }
  });

  it('accepts only the configured edition or the exact pair, independent of portfolio order', async () => {
    const spanish = { id: '987', username: 'gwj_es' };
    const paging = { cursors: { before: 'a', after: 'b' } };
    for (const [language, current, peer] of [
      ['en', profile, spanish],
      ['es', spanish, profile],
    ] as const) {
      const account = { accountId: current.id, peerAccountId: peer.id, token: grant.token };
      for (const data of [[current], [current, peer], [peer, current]]) {
        graph.mockResolvedValueOnce(Response.json({ data, paging }));
        expect(await checkEditionProfile('instagram-unified', account, language)).toBe('verified');
      }
      for (const response of [
        { data: [peer] },
        { data: [current, current] },
        { data: [peer, peer] },
        { data: [current, { ...peer, id: '777' }] },
        { data: [current, { ...peer, username: 'unrelated' }] },
        { data: [current, { ...peer, username: current.username }] },
        { data: [current, { ...peer, id: current.id }] },
        {
          data: [
            { ...current, username: peer.username },
            { ...peer, username: current.username },
          ],
        },
        { data: [peer, current, { id: '777', username: 'unrelated' }] },
        { data: [peer, current], paging: { ...paging, next: 'more' } },
        { data: [peer, current], paging: { previous: 'more' } },
      ]) {
        graph.mockResolvedValueOnce(Response.json(response));
        expect(await checkEditionProfile('instagram-unified', account, language)).not.toBe(
          'verified',
        );
      }
    }
    const repeated = { ...grant, peerAccountId: profile.id };
    graph.mockResolvedValueOnce(Response.json({ data: [profile, { ...spanish, id: profile.id }] }));
    expect(await checkEditionProfile('instagram-unified', repeated, 'en')).not.toBe('verified');
  });

  it('checks the linked Instagram business account and Threads user without posting to Facebook', async () => {
    const env = {
      INSTAGRAM_ACCOUNT_ID: '123',
      INSTAGRAM_PAGE_TOKEN: grant.token,
      FACEBOOK_PAGE_ID: '432',
      THREADS_ENABLED: true,
      THREADS_USER_ID: '456',
      THREADS_ACCESS_TOKEN: 'mock-threads',
    } as Env;
    const storeImage = mock(async () => ({ url: 'unused', variants: [] }));
    const channels = [
      ...instagramChannels(env, { storeImage }),
      ...threadsChannels(env, { storeImage }),
    ];
    expect(facebookChannels(env).some((c) => c.isEnabled())).toBe(false);
    graph
      .mockResolvedValueOnce(Response.json({ instagram_business_account: profile }))
      .mockResolvedValueOnce(Response.json({ id: '456', username: 'GlobalWorldJournal' }));
    expect(await metaProfileStatus(channels)).toEqual({
      instagram: 'verified',
      threads: 'verified',
      es: { instagram: 'missing_credentials', threads: 'disabled' },
    });
    expect(storeImage).not.toHaveBeenCalled();
    expect(graph).toHaveBeenCalledTimes(2);
    for (const [index, [url, options]] of graph.mock.calls.entries()) {
      const target = new URL(String(url));
      expect(target.pathname).toEndWith('/me');
      expect(target.hostname).toBe(index === 0 ? 'graph.facebook.com' : 'graph.threads.com');
      expect(target.searchParams.get('fields')).toBe(
        index === 0 ? 'instagram_business_account{id,username}' : 'id,username',
      );
      expect(options).toMatchObject({
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: index === 0 ? 'Bearer mock-ig' : 'Bearer mock-threads' },
      });
      expect(target.searchParams.has('access_token')).toBe(false);
    }
  });

  it('uses distinct Spanish grants and rejects cross-wired accounts even when the ID matches', async () => {
    const env = {
      INSTAGRAM_ACCOUNT_ID_ES: '234',
      INSTAGRAM_PAGE_TOKEN_ES: 'mock-page-es',
      FACEBOOK_PAGE_ID_ES: '1234',
      THREADS_ENABLED_ES: true,
      THREADS_USER_ID_ES: '567',
      THREADS_ACCESS_TOKEN_ES: 'mock-threads-es',
    } as Env;
    const storeImage = mock(async () => ({ url: 'unused', variants: [] }));
    const channels = [
      ...instagramChannels(env, { storeImage }),
      ...threadsChannels(env, { storeImage }),
    ];
    expect(facebookChannels(env).some((ch) => ch.isEnabled())).toBe(false);
    graph
      .mockResolvedValueOnce(
        Response.json({ instagram_business_account: { id: '234', username: 'GWJ_ES' } }),
      )
      .mockResolvedValueOnce(Response.json({ id: '567', username: 'gwj_es' }))
      .mockResolvedValueOnce(
        Response.json({ instagram_business_account: { id: '234', username: profile.username } }),
      )
      .mockResolvedValueOnce(Response.json({ id: '567', username: profile.username }));
    expect(await metaProfileStatus(channels)).toEqual({
      instagram: 'missing_credentials',
      threads: 'disabled',
      es: { instagram: 'verified', threads: 'verified' },
    });
    expect((await metaProfileStatus(channels)).es).toEqual({
      instagram: 'wrong_account',
      threads: 'wrong_account',
    });
    expect(graph.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: 'Bearer mock-page-es' });
    expect(graph.mock.calls[1]?.[1]?.headers).toEqual({ Authorization: 'Bearer mock-threads-es' });
    expect(storeImage).not.toHaveBeenCalled();
  });

  it('requires both the configured numeric ID and the newsroom username', async () => {
    graph
      .mockResolvedValueOnce(
        Response.json({ instagram_business_account: { ...profile, id: '888' } }),
      )
      .mockResolvedValueOnce(Response.json({ ...profile, username: 'another' }));
    expect(await checkEditionProfile('instagram', grant, 'en')).toBe('wrong_account');
    expect(await checkEditionProfile('threads', grant, 'en')).toBe('wrong_account');
  });

  it('does not expose a missing link, refused grant or invalid response as a verified account', async () => {
    expect(await checkEditionProfile('threads', undefined, 'en')).toBe('missing_credentials');
    expect(graph).not.toHaveBeenCalled();
    graph
      .mockResolvedValueOnce(Response.json({ id: '123' }))
      .mockResolvedValueOnce(Response.json({ error: { message: grant.token } }, { status: 403 }))
      .mockRejectedValueOnce(new Error(grant.token));
    expect(await checkEditionProfile('instagram', grant, 'en')).toBe('unverified');
    expect(await checkEditionProfile('threads', grant, 'en')).toBe('unverified');
    expect(await checkEditionProfile('threads', grant, 'en')).toBe('unverified');
  });
});

it('keeps diagnostic codes private and never echoes provider details or errors', async () => {
  const env = {
    INSTAGRAM_ACCOUNT_ID: grant.accountId,
    INSTAGRAM_ACCESS_TOKEN: grant.token,
    THREADS_ENABLED: true,
    THREADS_USER_ID: '456',
    THREADS_ACCESS_TOKEN: 'test-thread',
  } as Env;
  const upload = { storeImage: mock(async () => ({ url: 'unused', variants: [] })) };
  const channels = [...instagramChannels(env, upload), ...threadsChannels(env, upload)];
  const failure = {
    error: { code: 190, error_subcode: 463, message: grant.token, fbtrace_id: 'private' },
  };
  graph
    .mockResolvedValueOnce(Response.json(failure, { status: 400 }))
    .mockRejectedValueOnce(new Error(grant.token));
  const diagnostics = {};
  const results = await metaProfileStatus(channels, diagnostics);
  expect(results).toEqual({
    instagram: 'unverified',
    threads: 'unverified',
    es: { instagram: 'missing_credentials', threads: 'disabled' },
  });
  expect(JSON.parse(JSON.stringify(diagnostics))).toEqual({
    'instagram:en': { reason: 'provider', status: 400, code: 190, subcode: 463 },
    'threads:en': { reason: 'network' },
  });
  expect(upload.storeImage).not.toHaveBeenCalled();
  graph
    .mockResolvedValueOnce(Response.json({ error: { code: grant.token } }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ username: grant.token }));
  await metaProfileStatus(channels, diagnostics);
  expect(JSON.parse(JSON.stringify(diagnostics))).toEqual({
    'instagram:en': { reason: 'provider', status: 403 },
    'threads:en': { reason: 'profile_schema', status: 200 },
  });
});
