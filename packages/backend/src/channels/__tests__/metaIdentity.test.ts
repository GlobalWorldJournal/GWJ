import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { Env } from '../../env';
import { checkPrimaryProfile, primaryProfileStatus } from '../metaIdentity';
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

describe('primary account verification', () => {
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
    expect(await primaryProfileStatus(channels)).toEqual({
      instagram: 'verified',
      threads: 'verified',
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

  it('requires both the configured numeric ID and the newsroom username', async () => {
    graph
      .mockResolvedValueOnce(
        Response.json({ instagram_business_account: { ...profile, id: '888' } }),
      )
      .mockResolvedValueOnce(Response.json({ ...profile, username: 'another' }));
    expect(await checkPrimaryProfile('instagram', grant)).toBe('wrong_account');
    expect(await checkPrimaryProfile('threads', grant)).toBe('wrong_account');
  });

  it('does not expose a missing link, refused grant or invalid response as a verified account', async () => {
    expect(await checkPrimaryProfile('threads', undefined)).toBe('missing_credentials');
    expect(graph).not.toHaveBeenCalled();
    graph
      .mockResolvedValueOnce(Response.json({ id: '123' }))
      .mockResolvedValueOnce(Response.json({ error: { message: grant.token } }, { status: 403 }))
      .mockRejectedValueOnce(new Error(grant.token));
    expect(await checkPrimaryProfile('instagram', grant)).toBe('unverified');
    expect(await checkPrimaryProfile('threads', grant)).toBe('unverified');
    expect(await checkPrimaryProfile('threads', grant)).toBe('unverified');
  });
});
