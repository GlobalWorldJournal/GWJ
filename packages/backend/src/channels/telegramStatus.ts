import { z } from 'zod';
import type { Env } from '../env';

const READ_TIMEOUT_MS = 8_000;
const API_BASE = 'https://api.telegram.org';
const bot = z.object({ id: z.number().int().positive().safe(), is_bot: z.literal(true) });
const membership = z.object({
  user: bot,
  status: z.string(),
  can_post_messages: z.boolean().optional(),
});

// The token is part of the URL. Never log a response, a request or a fetch error.
async function readBot<T>(
  token: string,
  method: 'getMe' | 'getChatMember',
  payload: Record<string, string | number>,
  schema: z.ZodType<T>,
) {
  try {
    const response = await fetch(`${API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (response.status === 401) return { error: 'unauthorized' } as const;
    if (response.status === 403) return { error: 'forbidden' } as const;
    if (response.status === 429) return { error: 'rate_limited' } as const;
    if (!response.ok) return { error: 'request_failed' } as const;
    const reply = z
      .object({ ok: z.literal(true), result: z.unknown() })
      .parse(await response.json());
    return { value: schema.parse(reply.result) } as const;
  } catch {
    return { error: method === 'getMe' ? 'bot_unverified' : 'membership_unverified' } as const;
  }
}

/** Read-only permission check. A successful result does not claim delivery. */
export async function telegramStatus(env: Env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return { en: 'missing_credentials', es: 'missing_credentials' } as const;
  if (env.TELEGRAM_CHANNEL.toLowerCase() === env.TELEGRAM_CHANNEL_ES.toLowerCase()) {
    return { en: 'duplicate_channel', es: 'duplicate_channel' } as const;
  }
  const identity = await readBot(token, 'getMe', {}, bot);
  if (identity.error) return { en: identity.error, es: identity.error };
  const userId = identity.value.id;
  const check = async (chat: string) => {
    const member = await readBot(
      token,
      'getChatMember',
      { chat_id: chat, user_id: userId },
      membership,
    );
    if (member.error) return member.error;
    if (member.value.user.id !== userId) return 'wrong_bot';
    if (member.value.status !== 'administrator') return 'not_admin';
    return member.value.can_post_messages === true ? 'verified' : 'cannot_post';
  };
  const [en, es] = await Promise.all([check(env.TELEGRAM_CHANNEL), check(env.TELEGRAM_CHANNEL_ES)]);
  return { en, es };
}
