import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import type { Article } from '@gwj/shared-types';
import type { Env } from '../../env';
import { InstagramError, instagramChannels } from '../instagramChannel';

const CDN = 'https://cdn.example.test';
const CARD = `${CDN}/articles/social-cards/card.jpg`;
const PHOTO = `${CDN}/articles/bridge.jpg`;
const GRAPH = 'https://graph.facebook.com/v26.0';
const UNIFIED = 'https://graph.facebook.com/v27.0';
const ASSIGNMENTS = `${UNIFIED}/me/assigned_instagram_accounts?fields=id,username`;
const english = { id: '11', username: 'globalworldjournal' };
const spanish = { id: '22', username: 'gwj_es' };
const story = {
  language: 'en',
  status: 'published',
  slug: 'bridge-opens',
  title: 'New bridge opens',
  deck: 'The bridge links two towns.',
  heroImage: { url: PHOTO, alt: 'A bridge over a river.' },
  updatedAt: '2026-01-08T10:00:00.000Z',
  featured: 1,
} as Article;
const state = {
  accountId: '11',
  language: 'en',
  containerId: '33',
  revision: story.updatedAt,
  submitted: false,
};
const jpeg = Buffer.from('JPEG');
let graph: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>;

function setup(options: Partial<Env> = {}, language = 'en') {
  const env = {
    FEDIVERSE_DOMAIN: 'example.test',
    CDN_BASE_URL: CDN,
    INSTAGRAM_ACCOUNT_ID: '11',
    FACEBOOK_PAGE_TOKEN: 'page-en',
    INSTAGRAM_DELETE_USER_TOKEN: 'user-en',
    INSTAGRAM_ACCOUNT_ID_ES: '22',
    FACEBOOK_PAGE_TOKEN_ES: 'page-es',
    ...options,
  } as Env;
  const storeImage = mock(async () => ({ url: CARD, variants: [] }));
  const render = mock(async () => jpeg);
  const channel = instagramChannels(env, { storeImage }, render).find(
    (entry) => entry.name === `instagram:${language}`,
  );
  if (!channel) throw new Error('Missing channel');
  const checkpoint = mock(async (_ref: Record<string, unknown>) => undefined);
  return { channel, storeImage, render, context: { deliveryId: 7, checkpoint } };
}

function ready() {
  graph
    .mockResolvedValueOnce(Response.json({ id: '33' }))
    .mockResolvedValueOnce(Response.json({ id: '33', status_code: 'FINISHED' }))
    .mockResolvedValueOnce(Response.json({ id: '44' }));
}

function fields(index: number) {
  const init = graph.mock.calls[index]?.[1] as RequestInit;
  return Object.fromEntries(new URLSearchParams(String(init.body)));
}

beforeEach(() => {
  graph = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
});
afterEach(() => graph.mockRestore());

describe('instagramChannels', () => {
  for (const [language, current, peer] of [
    ['en', english, spanish],
    ['es', spanish, english],
  ] as const) {
    it(`uses only the ${language} Unified Login grant and Graph version for all stages`, async () => {
      const accountId = current.id;
      const { channel, context } = setup(
        {
          INSTAGRAM_ACCESS_TOKEN: 'bisu-en',
          INSTAGRAM_ACCESS_TOKEN_ES: 'bisu-es',
          INSTAGRAM_PAGE_TOKEN: 'dedicated-page-en',
          INSTAGRAM_PAGE_TOKEN_ES: 'dedicated-page-es',
        },
        language,
      );
      graph.mockResolvedValueOnce(Response.json({ data: [peer, current] }));
      ready();
      expect(await channel.checkConnection?.()).toBe('verified');
      const post = await channel.publish({ ...story, language }, context);
      const caption = fields(1).caption;
      expect(caption).not.toContain('https://');
      expect(caption).toEndWith(
        language === 'en'
          ? '\n\nRead the full story at the link in our bio.'
          : '\n\nLee la noticia completa en el enlace de la bio.',
      );
      const identity = { accountId, language, unifiedLogin: true };
      expect(post).toEqual({ ...identity, mediaId: '44' });
      expect(context.checkpoint.mock.calls).toEqual([
        [{ ...state, ...identity }],
        [{ ...state, ...identity, submitted: true }],
      ]);
      expect(graph.mock.calls.map(([url]) => url)).toEqual([
        ASSIGNMENTS,
        `${UNIFIED}/${accountId}/media`,
        `${UNIFIED}/33?fields=status_code`,
        `${UNIFIED}/${accountId}/media_publish`,
      ]);
      for (const [, request] of graph.mock.calls) {
        expect(request).toMatchObject({
          headers: { Authorization: `Bearer bisu-${language}` },
          redirect: 'error',
        });
        expect(String(request?.body)).not.toContain('bisu-');
      }
    });
  }

  it('does not accept a second assignment for a Page-only or incomplete peer edition', async () => {
    for (const peer of [
      {},
      { INSTAGRAM_PAGE_TOKEN_ES: 'dedicated-page-es' },
      { INSTAGRAM_ACCESS_TOKEN_ES: 'bisu-es', INSTAGRAM_ACCOUNT_ID_ES: undefined },
    ]) {
      const { channel } = setup({ INSTAGRAM_ACCESS_TOKEN: 'bisu-en', ...peer });
      graph.mockResolvedValueOnce(Response.json({ data: [english, spanish] }));
      expect(await channel.checkConnection?.()).not.toBe('verified');
    }
    expect(graph).toHaveBeenCalledTimes(3);
    for (const [url, options] of graph.mock.calls) {
      expect(url).toBe(ASSIGNMENTS);
      expect(options).toMatchObject({ method: 'GET' });
    }
  });

  it('never falls back to Page grants after invalid, duplicated or refused Unified Login grants', async () => {
    for (const config of [
      { INSTAGRAM_ACCESS_TOKEN: 'bad token' },
      { INSTAGRAM_ACCESS_TOKEN: 'same', INSTAGRAM_ACCESS_TOKEN_ES: 'same' },
      { INSTAGRAM_ACCESS_TOKEN: 'bisu-en', INSTAGRAM_ACCOUNT_ID_ES: '11' },
    ]) {
      expect(setup(config).channel.isEnabled()).toBe(false);
    }
    const { channel, context } = setup({ INSTAGRAM_ACCESS_TOKEN: 'bisu-en' });
    graph.mockResolvedValueOnce(Response.json({ error: { message: 'bisu-en' } }, { status: 403 }));
    expect(await channel.checkConnection?.()).toBe('unverified');
    graph.mockResolvedValueOnce(
      Response.json({ error: { code: 190, message: 'bisu-en' } }, { status: 401 }),
    );
    await expect(channel.publish(story, context)).rejects.toThrow(
      /^instagram media: invalid response, HTTP 401, Graph code 190$/,
    );
    expect(graph.mock.calls.map(([url]) => url)).toEqual([ASSIGNMENTS, `${UNIFIED}/11/media`]);
  });

  it('cannot switch APIs during a retry or use Page credentials on a Unified Login post for withdrawal', async () => {
    const { channel, context } = setup({ INSTAGRAM_ACCESS_TOKEN: 'bisu-en' });
    const page = setup().channel;
    const pending = { ...state, unifiedLogin: true, _pendingDeliveryId: 7 };
    await expect(page.publish(story, { ...context, pending })).rejects.toThrow(InstagramError);
    await expect(channel.publish(story, { ...context, pending: state })).rejects.toThrow(
      InstagramError,
    );
    await channel.retract?.(pending);
    await expect(channel.retract?.({ ...pending, submitted: true })).rejects.toThrow(
      'reconciliation required',
    );
    const post = { accountId: '11', language: 'en', unifiedLogin: true, mediaId: '44' };
    for (const ch of [page, channel]) {
      await expect(ch.retract?.(post)).rejects.toThrow('manual withdrawal');
    }
    expect(graph).not.toHaveBeenCalled();
  });

  it('publishes through the linked Page only after FINISHED and a durable checkpoint', async () => {
    const { channel, storeImage, render, context } = setup();
    ready();
    expect(channel.usesCheckpoints).toBe(true);
    expect(await channel.publish(story, context)).toEqual({
      accountId: '11',
      language: 'en',
      mediaId: '44',
    });
    expect(render).toHaveBeenCalledWith(story, CDN);
    expect(storeImage).toHaveBeenCalledWith(
      jpeg,
      'instagram-card.jpg',
      'image/jpeg',
      'articles/social-cards/',
    );
    expect(context.checkpoint.mock.calls).toEqual([[state], [{ ...state, submitted: true }]]);
    expect(
      graph.mock.calls.map(([url, options]) => [String(url), (options as RequestInit).method]),
    ).toEqual([
      [`${GRAPH}/11/media`, 'POST'],
      [`${GRAPH}/33?fields=status_code`, 'GET'],
      [`${GRAPH}/11/media_publish`, 'POST'],
    ]);
    for (const [, options] of graph.mock.calls) {
      const init = options as RequestInit;
      expect(init.headers).toEqual({ Authorization: 'Bearer page-en' });
      expect(init.redirect).toBe('error');
      expect(String(init.body)).not.toContain('page-en');
    }
    expect(fields(0)).toEqual({
      image_url: CARD,
      caption:
        'New bridge opens\n\nThe bridge links two towns.\n\nRead the full story at the link in our bio.',
      alt_text: 'Headline “New bridge opens”. A bridge over a river.',
    });
    expect(fields(2)).toEqual({ creation_id: '33' });
  });

  it('uses the Spanish bio prompt, its own Page token and the photo caption if alt is blank', async () => {
    const { channel, context } = setup({}, 'es');
    ready();
    await channel.publish(
      {
        ...story,
        language: 'es',
        title: 'Abre un nuevo puente',
        deck: ' ABRE  UN NUEVO PUENTE. ',
        heroImage: { url: PHOTO, alt: ' ', caption: 'Un puente sobre un río.' },
      },
      context,
    );
    expect(fields(0)).toEqual({
      image_url: CARD,
      caption: 'Abre un nuevo puente\n\nLee la noticia completa en el enlace de la bio.',
      alt_text: 'Titular «Abre un nuevo puente». Un puente sobre un río.',
    });
    expect(graph.mock.calls[0]?.[0]).toBe(`${GRAPH}/22/media`);
    for (const [, options] of graph.mock.calls) {
      expect((options as RequestInit).headers).toEqual({ Authorization: 'Bearer page-es' });
    }
  });

  it('keeps French off until its own pair is supplied and localizes the post', async () => {
    expect(setup({}, 'fr').channel.isEnabled()).toBe(false);
    const { channel, context } = setup(
      { INSTAGRAM_ACCOUNT_ID_FR: '66', FACEBOOK_PAGE_TOKEN_FR: 'page-fr' },
      'fr',
    );
    ready();
    await channel.publish(
      {
        ...story,
        language: 'fr',
        title: 'Le nouveau pont',
        deck: 'Le nouveau pont',
        heroImage: { url: PHOTO, alt: 'Le fleuve.' },
      },
      context,
    );
    expect(fields(0)).toEqual({
      image_url: CARD,
      caption: 'Le nouveau pont\n\nRetrouvez l’article complet via le lien en bio.',
      alt_text: 'Titre «\u202fLe nouveau pont\u202f». Le fleuve.',
    });
    expect(graph.mock.calls[0]?.[0]).toBe(`${GRAPH}/66/media`);
    expect(graph.mock.calls[0]?.[1]).toMatchObject({
      headers: { Authorization: 'Bearer page-fr' },
    });
  });

  it('bounds both text fields while preserving graphemes and the entire bio prompt', async () => {
    const { channel, context } = setup();
    ready();
    await channel.publish(
      {
        ...story,
        deck: '📰'.repeat(2200),
        heroImage: { url: PHOTO, alt: '📷'.repeat(1000) },
      },
      context,
    );
    const fieldsSent = fields(0);
    expect(fieldsSent.caption?.length).toBeLessThanOrEqual(2200);
    expect(fieldsSent.alt_text?.length).toBeLessThanOrEqual(1000);
    expect(fieldsSent.caption).toEndWith('📰…\n\nRead the full story at the link in our bio.');
    expect(fieldsSent.alt_text).toEndWith('📷…');
  });

  it('skips drafts, other editions, missing photos and absent or shared credentials', async () => {
    const { channel, context, render } = setup();
    for (const changes of [
      { status: 'draft' },
      { language: 'es' },
      { heroImage: undefined },
    ] as const) {
      await channel.publish({ ...story, ...changes }, context);
    }
    expect(render).not.toHaveBeenCalled();
    for (const config of [
      { FACEBOOK_PAGE_TOKEN: undefined },
      { INSTAGRAM_ACCOUNT_ID: undefined },
      { INSTAGRAM_ACCOUNT_ID_ES: '11' },
      { FACEBOOK_PAGE_TOKEN_ES: 'page-en' },
    ]) {
      const disabled = setup(config).channel;
      expect(disabled.isEnabled()).toBe(false);
      await disabled.publish(story, context);
    }
    expect(graph).not.toHaveBeenCalled();
  });

  it('only sends featured articles with a hero, including on retries', async () => {
    const { channel, context, render } = setup();
    await channel.publish({ ...story, featured: 0 }, context);
    await channel.publish({ ...story, featured: 0 }, { ...context, pending: state });
    await channel.publish({ ...story, heroImage: undefined }, { ...context, pending: state });
    expect(render).not.toHaveBeenCalled();
    expect(graph).not.toHaveBeenCalled();
    ready();
    await channel.publish({ ...story, featured: 2 }, context);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('resumes an eligible unsubmitted container without rendering again', async () => {
    const { channel, context, render } = setup();
    graph
      .mockResolvedValueOnce(Response.json({ status_code: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(Response.json({ status_code: 'FINISHED' }))
      .mockResolvedValueOnce(Response.json({ id: '44' }));
    const retry = { ...context, pending: state };
    await expect(channel.publish(story, retry)).rejects.toThrow(InstagramError);
    expect(context.checkpoint).not.toHaveBeenCalled();
    await channel.publish(story, retry);
    expect(render).not.toHaveBeenCalled();
    expect(fields(2)).toEqual({ creation_id: '33' });
  });

  for (const status of ['IN_PROGRESS', 'ERROR', 'EXPIRED', 'PUBLISHED', undefined]) {
    it(`does not publish when the status is ${status}`, async () => {
      const { channel, context } = setup();
      graph
        .mockResolvedValueOnce(Response.json({ id: '33' }))
        .mockResolvedValueOnce(Response.json({ status_code: status }));
      await expect(channel.publish(story, context)).rejects.toThrow(InstagramError);
      expect(context.checkpoint.mock.calls).toEqual([[state]]);
      expect(graph).toHaveBeenCalledTimes(2);
    });
  }

  it('replaces an unsubmitted card after an edit and refuses stale or malformed checkpoints', async () => {
    const { channel, context } = setup();
    for (const changes of [
      { accountId: '22' },
      { language: 'es' },
      { containerId: '../bad' },
      { submitted: 'false' },
    ]) {
      await expect(
        channel.publish(story, { ...context, pending: { ...state, ...changes } }),
      ).rejects.toThrow(InstagramError);
    }
    await expect(channel.publish(story, { deliveryId: 7 })).rejects.toThrow(InstagramError);
    expect(graph).not.toHaveBeenCalled();
    ready();
    await channel.publish(story, {
      ...context,
      pending: { ...state, revision: 'older', containerId: '55' },
    });
    expect(context.checkpoint.mock.calls[0]).toEqual([state]);
    expect(fields(2)).toEqual({ creation_id: '33' });
  });

  it('stops before the final POST if the durable checkpoint fails', async () => {
    const { channel, context } = setup();
    context.checkpoint.mockRejectedValueOnce(new Error('lost lease'));
    graph.mockResolvedValueOnce(Response.json({ status_code: 'FINISHED' }));
    await expect(channel.publish(story, { ...context, pending: state })).rejects.toThrow(
      'lost lease',
    );
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it('does not replay a publish whose response was lost, even after an edit or withdrawal', async () => {
    const { channel, context } = setup();
    graph
      .mockResolvedValueOnce(Response.json({ status_code: 'FINISHED' }))
      .mockRejectedValueOnce(new Error('page-en New bridge opens'));
    await expect(channel.publish(story, { ...context, pending: state })).rejects.toThrow(
      /^instagram media_publish: network request failed$/,
    );
    const pending = { ...state, submitted: true, _pendingDeliveryId: 7 };
    expect(context.checkpoint.mock.calls).toEqual([[{ ...state, submitted: true }]]);
    await expect(
      channel.publish({ ...story, updatedAt: 'later' }, { ...context, pending }),
    ).rejects.toThrow('reconciliation required');
    await expect(channel.retract?.(pending)).rejects.toThrow('reconciliation required');
    expect(graph).toHaveBeenCalledTimes(2);
  });

  it('keeps remote error messages and card details out of errors', async () => {
    const { channel, context, render } = setup();
    const message = 'page-en New bridge opens';
    render.mockRejectedValueOnce(new Error(message));
    await expect(channel.publish(story, context)).rejects.toThrow(
      /^instagram social-card: could not prepare the article card$/,
    );
    graph.mockResolvedValueOnce(Response.json({ error: { code: 100, message } }, { status: 400 }));
    await expect(channel.publish(story, context)).rejects.toThrow(
      /^instagram media: invalid response, HTTP 400, Graph code 100$/,
    );
    expect(context.checkpoint).not.toHaveBeenCalled();
  });

  it('never sends a Page token or a different edition’s User grant for deletion', async () => {
    for (const token of [undefined, 'page-en']) {
      const { channel } = setup({
        INSTAGRAM_DELETE_USER_TOKEN: token,
        INSTAGRAM_DELETE_USER_TOKEN_ES: 'user-es',
      });
      await expect(channel.retract?.({ mediaId: '44' })).rejects.toThrow('User grant');
    }
    expect(graph).not.toHaveBeenCalled();
  });

  it('withdraws legacy posts, rejects another account and keeps failed withdrawals retryable', async () => {
    const { channel } = setup();
    await channel.retract?.({ ...state, _pendingDeliveryId: 7 });
    await expect(channel.retract?.({ accountId: '22', mediaId: '44' })).rejects.toThrow(
      InstagramError,
    );
    expect(graph).not.toHaveBeenCalled();
    graph
      .mockResolvedValueOnce(Response.json({ success: true, deleted_id: '44' }))
      .mockResolvedValueOnce(Response.json({ error: { code: 100 } }, { status: 400 }));
    await channel.retract?.({ mediaId: '44' });
    expect(graph.mock.calls[0]?.[0]).toBe(`${GRAPH}/44`);
    expect(graph.mock.calls[0]?.[1]).toMatchObject({
      method: 'DELETE',
      headers: { Authorization: 'Bearer user-en' },
    });
    await expect(
      channel.retract?.({ mediaId: '44', accountId: '11', language: 'en' }),
    ).rejects.toThrow(InstagramError);
  });
});
