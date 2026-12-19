import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { Env } from '../../env';
import { telegramStatus } from '../telegramStatus';

const env = {
  TELEGRAM_BOT_TOKEN: 'mock-token',
  TELEGRAM_CHANNEL: '@english',
  TELEGRAM_CHANNEL_ES: '@spanish',
} as Env;
const user = { id: 123, is_bot: true };
const admin = { user, status: 'administrator', can_post_messages: true };
const ok = (result: unknown) => Response.json({ ok: true, result });
let api: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>;

beforeEach(() => {
  api = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});
afterEach(() => api.mockRestore());

describe('read-only Telegram status', () => {
  it('reads only this bot’s membership in each edition', async () => {
    api
      .mockResolvedValueOnce(ok(user))
      .mockResolvedValueOnce(ok(admin))
      .mockResolvedValueOnce(ok(admin));
    expect(await telegramStatus(env)).toEqual({ en: 'verified', es: 'verified' });
    expect(api).toHaveBeenCalledTimes(3);
    for (const [index, [url, options]] of api.mock.calls.entries()) {
      const method = index === 0 ? 'getMe' : 'getChatMember';
      expect(url).toBe(`https://api.telegram.org/botmock-token/${method}`);
      expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
      expect(JSON.parse(String(options?.body))).toEqual(
        index === 0 ? {} : { chat_id: index === 1 ? '@english' : '@spanish', user_id: user.id },
      );
    }
  });

  it('checks administrator status, identity and affirmative permissions independently', async () => {
    for (const [member, code] of [
      [{ ...admin, status: 'member' }, 'not_admin'],
      [{ ...admin, user: { ...user, id: 456 } }, 'wrong_bot'],
      [{ ...admin, can_post_messages: false }, 'cannot_post'],
      [{ user, status: 'administrator' }, 'cannot_post'],
      [{ ...admin, can_post_messages: 'true' }, 'membership_unverified'],
    ] as const) {
      api
        .mockResolvedValueOnce(ok(user))
        .mockResolvedValueOnce(ok(member))
        .mockResolvedValueOnce(ok(admin));
      expect(await telegramStatus(env)).toEqual({ en: code, es: 'verified' });
    }
  });

  it('never returns server messages, rejected URLs or IDs', async () => {
    api
      .mockResolvedValueOnce(ok(user))
      .mockResolvedValueOnce(Response.json({ description: 'sensitive' }, { status: 403 }))
      .mockRejectedValueOnce(new Error('mock-token'));
    expect(await telegramStatus(env)).toEqual({ en: 'forbidden', es: 'membership_unverified' });
    api.mockResolvedValueOnce(ok({ ...user, is_bot: false }));
    expect(await telegramStatus(env)).toEqual({ en: 'bot_unverified', es: 'bot_unverified' });
    expect(api).toHaveBeenCalledTimes(4);
  });

  it('stops before any network access on absent credentials or a shared destination', async () => {
    expect(await telegramStatus({ ...env, TELEGRAM_BOT_TOKEN: undefined })).toEqual({
      en: 'missing_credentials',
      es: 'missing_credentials',
    });
    expect(await telegramStatus({ ...env, TELEGRAM_CHANNEL_ES: '@English' })).toEqual({
      en: 'duplicate_channel',
      es: 'duplicate_channel',
    });
    expect(api).not.toHaveBeenCalled();
  });
});
