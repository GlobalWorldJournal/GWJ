// @vitest-environment node
// The worker is server-side code (no DOM). Run it under Node's global fetch/
// Request/Response so cross-realm AbortSignal checks behave like the real
// Cloudflare runtime (jsdom's Request rejects a foreign signal).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  authorSlug,
  localePrefix,
  SUPPORTED_LANGUAGES,
  writersForEdition,
} from '@gwj/shared-types';
// The SEO worker (src/worker, bundled to dist/_worker.js); we import its module
// default and drive its fetch() to verify path-based locale parsing.
import worker from '../../worker';

const SHELL =
  '<!doctype html><html lang="en"><head><title>App</title><link rel="alternate" type="application/rss+xml" href="/feed.xml" /></head><body><div id="root"></div></body></html>';
const SITE = 'https://globalworldjournal.com';
const API = 'https://api.example.test';

/** A fake env whose ASSETS always serves the SPA shell. */
function makeEnv() {
  return {
    SITE_URL: SITE,
    API_BASE_URL: API,
    ASSETS: { fetch: vi.fn().mockResolvedValue(new Response(SHELL, { status: 200 })) },
  };
}

function get(path: string, env = makeEnv()) {
  return worker.fetch(new Request(`${SITE}${path}`), env);
}

/** An article exactly as the public API returns it (the worker validates it). */
function apiArticle(overrides: Record<string, unknown>) {
  return {
    id: 'a'.repeat(24),
    title: 'A story',
    category: 'World',
    language: 'en',
    author: 'Ana',
    body: 'Texto.',
    status: 'published',
    featured: 0,
    tags: [],
    seo: {},
    publishedAt: '2026-06-23T00:00:00.000Z',
    createdAt: '2026-06-23T00:00:00.000Z',
    updatedAt: '2026-06-23T00:00:00.000Z',
    ...overrides,
  };
}

/** A page of articles as the public list endpoint returns it. */
function apiPage(data: unknown[]) {
  return { data, pagination: { page: 1, limit: 50, total: data.length, totalPages: 1 } };
}

// Home and section requests now fetch their initial list. Tests which inspect
// only the head should exercise the shell fallback without external traffic.
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('visible reader lists', () => {
  it('renders the editorial lead and only published, in-edition links on first paint', async () => {
    const page = apiPage([
      apiArticle({ slug: 'second', title: 'Secondary story' }),
      apiArticle({ slug: 'lead', id: 'b'.repeat(24), title: 'News </script> & more', featured: 2 }),
      apiArticle({ slug: 'wrong-edition', language: 'es' }),
      apiArticle({ slug: 'private-draft', status: 'draft' }),
      apiArticle({ slug: 'broken-slug?query' }),
    ]);
    const api = vi.fn().mockResolvedValue(Response.json(page));
    vi.stubGlobal('fetch', api);
    const html = await (await get('/')).text();
    expect(api.mock.calls[0]?.[0]).toBe(
      `${API}/api/articles?sort=latest&limit=50&page=1&language=en`,
    );
    expect(html).toContain('<main id="main"');
    expect(html).toContain('href="/article/lead">News &lt;/script&gt; &amp; more</a>');
    expect(html).toContain('href="/article/second"');
    expect(html.indexOf('href="/article/lead"')).toBeLessThan(
      html.indexOf('href="/article/second"'),
    );
    expect(html).toContain('<time datetime="2026-06-23T00:00:00.000Z">');
    expect(html).toContain('id="gwj-list"');
    expect(html).not.toMatch(/wrong-edition|private-draft|broken-slug/);
  });

  it('scopes the first section page and its links to the edition and section', async () => {
    const page = apiPage([
      apiArticle({ slug: 'internacional', language: 'es' }),
      apiArticle({ slug: 'otra-seccion', language: 'es', category: 'Opinion' }),
      apiArticle({ slug: 'other-edition' }),
    ]);
    const api = vi.fn().mockResolvedValue(Response.json(page));
    vi.stubGlobal('fetch', api);
    const html = await (await get('/es/world')).text();
    expect(api.mock.calls[0]?.[0]).toContain('limit=20&page=1&language=es&category=World');
    expect(html).toContain('href="/es/article/internacional"');
    expect(html).not.toMatch(/otra-seccion|other-edition/);
  });

  it('validates exact tag labels without inventing translations', async () => {
    const story = apiArticle({ slug: 'cumbre', language: 'es', tags: ['UE/OTAN'] });
    const api = vi.fn().mockResolvedValue(Response.json(apiPage([story])));
    vi.stubGlobal('fetch', api);
    const res = await get('/es/tag/UE%2FOTAN');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(api.mock.calls[0]?.[0]).toContain('language=es&tag=UE%2FOTAN');
    expect(html).toContain('href="/es/article/cumbre"');
    expect(html).toContain(`hreflang="es" href="${SITE}/es/tag/UE%2FOTAN"`);
    expect(html).not.toMatch(/hreflang="(fr|en)"/);
  });

  it('distinguishes missing tags from an outage', async () => {
    const api = vi
      .fn()
      .mockResolvedValueOnce(Response.json(apiPage([])))
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', api);
    for (const path of ['/es/tag/%20', '/es/tag/inexistente']) {
      const missing = await get(path);
      expect(missing.status).toBe(404);
      expect(await missing.text()).toContain('name="robots" content="noindex"');
    }
    expect(api).toHaveBeenCalledTimes(1);
    const offline = await get('/es/tag/valido');
    expect(offline.status).toBe(503);
    expect(offline.headers.get('retry-after')).toBeTruthy();
    expect(offline.headers.get('cache-control')).toBe('no-store');
  });

  it('still serves the localized shell when the list API hangs', async () => {
    vi.useFakeTimers();
    try {
      const api = vi.fn().mockReturnValue(new Promise(() => undefined));
      vi.stubGlobal('fetch', api);
      const request = get('/fr/world');
      await vi.advanceTimersByTimeAsync(1300);
      const res = await request;
      expect(api.mock.calls[0]?.[1]?.signal.aborted).toBe(true);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain('<html lang="fr">');
      expect(html).toContain('<div id="root"></div>');
      expect(html).not.toContain('id="gwj-list"');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('contextual article links', () => {
  it('uses only cached headlines of the same edition with a shared topic', async () => {
    const story = apiArticle({ slug: 'cumbre', language: 'es', tags: ['UE', 'OTAN'] });
    const similar = apiArticle({
      id: 'otro',
      slug: 'union',
      language: 'es',
      title: 'UE & <OTAN>',
      tags: ['ue', ' OTAN '],
      body: 'Do not embed this article.',
    });
    const page = apiPage([
      story,
      { ...similar, id: 'dos', slug: 'europa', title: 'Europa', tags: ['UE'] },
      similar,
      { ...similar, id: 'draft', slug: 'borrador', title: 'Draft', status: 'draft' },
      { ...similar, id: 'wrong', slug: 'english', title: 'Other', language: 'en' },
      { ...similar, id: 'alias', slug: 'alias' },
    ]);
    const cacheUrl = `${API}/api/articles?sort=latest&limit=50&page=1&language=es`;
    const match = vi.fn(async (url: string) =>
      url === cacheUrl ? Response.json(page) : undefined,
    );
    vi.stubGlobal('caches', { default: { match, put: vi.fn() } });
    const origin = vi.fn().mockResolvedValue(Response.json(story));
    vi.stubGlobal('fetch', origin);
    const html = await (await get('/es/article/cumbre')).text();
    expect(origin).toHaveBeenCalledTimes(1);
    expect(html).toContain('Noticias relacionadas');
    expect(html).toContain('UE &amp; &lt;OTAN&gt;');
    expect(html).toContain('href="/es/article/union"');
    expect(html).toContain('href="/es/article/europa"');
    expect(html.indexOf('/es/article/union')).toBeLessThan(html.indexOf('/es/article/europa'));
    expect(html).not.toMatch(/Do not embed|article\/(borrador|english|alias)/);
  });

  it('does not wait on a slow edition cache or issue a second origin request', async () => {
    const match = (url: string) => (url.includes('?') ? new Promise(() => undefined) : undefined);
    vi.stubGlobal('caches', { default: { match, put: vi.fn() } });
    const origin = vi.fn().mockResolvedValue(Response.json(apiArticle({ slug: 'regular' })));
    vi.stubGlobal('fetch', origin);
    const res = await get('/article/regular');
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('related-coverage');
    expect(origin).toHaveBeenCalledTimes(1);
  });
});

describe('worker brand and editorial images', () => {
  it('serves the same publisher logo and share card under every edition', async () => {
    for (const path of ['/', '/es', '/fr']) {
      const env = makeEnv();
      const origin = 'https://preview.example.test';
      env.SITE_URL = `${origin}/`;
      const html = await (await get(path, env)).text();
      expect(html).toContain(
        `"logo":{"@type":"ImageObject","url":"${origin}/brand/avatar.png","width":1080,"height":1080}`,
      );
      expect(html).toContain(`property="og:image" content="${origin}/brand/share.png"`);
      expect(html).toContain(`name="twitter:image" content="${origin}/brand/share.png"`);
      expect(html).toContain('property="og:image:width" content="1200"');
      expect(html).toContain('https://t.me/gwj_ES');
      expect(html).toContain('https://t.me/GWJOfficial');
      const username = path === '/es' ? 'gwj_es' : 'globalworldjournal';
      const other = path === '/es' ? 'globalworldjournal' : 'gwj_es';
      expect(html).toContain(`https://www.instagram.com/${username}/`);
      expect(html).toContain(`https://www.threads.com/@${username}`);
      expect(html).not.toContain(`https://www.instagram.com/${other}/`);
      expect(html).not.toContain(`https://www.threads.com/@${other}`);
      expect(html).toContain('property="og:image:height" content="630"');
      expect(html).toContain('name="twitter:card" content="summary_large_image"');
    }
  });

  it('keeps a text-only story and its feed free of share artwork', async () => {
    const story = apiArticle({ slug: 'text-only' });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(story))
        .mockResolvedValueOnce(Response.json(apiPage([story]))),
    );
    const html = await (await get('/article/text-only')).text();
    expect(html).toContain(`property="og:image" content="${SITE}/brand/share.png"`);
    expect(html).toContain(`"logo":{"@type":"ImageObject","url":"${SITE}/brand/avatar.png"`);
    expect(html).not.toContain('"image":[');
    expect(html).not.toContain('article:tag');
    expect(html).not.toContain('"keywords"');
    expect(html).not.toContain('<figure>');
    expect(html).not.toContain('rel="preload"');
    const feed = await (await get('/feed.xml')).text();
    expect(feed).not.toContain('/brand/');
    expect(feed).not.toContain('<media:content');
  });

  it('shares the hero and its escaped description when no separate card is set', async () => {
    const hero = { url: 'https://cdn.example.test/hero.webp', alt: 'A "$&" sign' };
    const story = apiArticle({ slug: 'photo', heroImage: hero, seo: { ogImage: '' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(story)));
    const html = await (await get('/article/photo')).text();
    expect(html).toContain(`property="og:image" content="${hero.url}"`);
    expect(html).toContain('name="twitter:image:alt" content="A &quot;$&amp;&quot; sign"');
    expect(html).toContain(
      '<figure><img src="https://cdn.example.test/hero.webp" alt="A &quot;$&amp;&quot; sign"',
    );
    expect(html).toContain(JSON.stringify(hero.alt));
    expect(html).not.toContain('/brand/share.png');
  });

  it('uses custom SEO fields even without a hero and localizes the sharing URL', async () => {
    const article = apiArticle({
      slug: 'economie',
      language: 'fr',
      seo: {
        metaTitle: 'Emploi & salaires',
        metaDescription: 'L’emploi en France',
        ogImage: `${SITE}/card.jpg?w=1200&h=630`,
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(article)));
    const html = await (await get('/fr/article/economie?ref=network')).text();
    expect(html).toContain(`property="og:url" content="${SITE}/fr/article/economie"`);
    expect(html).toContain('property="og:title" content="Emploi &amp; salaires"');
    expect(html).toContain('name="twitter:description" content="L’emploi en France"');
    expect(html).toContain(`name="twitter:image" content="${SITE}/card.jpg?w=1200&amp;h=630"`);
    expect(html).toContain('type="application/rss+xml" href="/fr/feed.xml"');
    expect(html).toContain('<p>Par Ana</p>');
    expect(html).not.toContain('<figure>');
    expect(html).not.toContain('"image":[');
    expect(html).not.toContain('/brand/share.png');
  });

  it('publishes the same six distinct, escaped topics in Open Graph and NewsArticle', async () => {
    const topics = ['Economía', 'R&D', 'A "quote"', '</script>', 'New York', 'Mundo'];
    const article = apiArticle({
      slug: 'temas',
      title: `${'An article title '.repeat(8)}with a complete ending`,
      language: 'es',
      tags: [
        ' Economía ',
        '  ',
        'ECONOMÍA',
        'X'.repeat(81),
        'R&D',
        'A "quote"',
        '</script>',
        'New   York',
        'Mundo',
        'Otro',
      ],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(article)));
    const html = await (await get('/es/article/temas')).text();
    expect(html.match(/property="article:tag"/g)).toHaveLength(topics.length);
    expect(html).toContain('property="article:tag" content="R&amp;D"');
    expect(html).toContain('property="article:tag" content="A &quot;quote&quot;"');
    expect(html).toContain('property="article:tag" content="&lt;/script&gt;"');
    const json = /<script type="application\/ld\+json" data-gwj-jsonld>(.*?)<\/script>/.exec(
      html,
    )?.[1];
    expect(JSON.parse(json ?? '{}')).toMatchObject({
      '@type': 'NewsArticle',
      keywords: topics,
      headline: article.title,
    });
  });

  it('preserves the asset URL, MIME type and cache policy without loading the SPA', async () => {
    for (const path of ['/brand/gwj.svg?lang=es', '/favicon.svg?v=2', '/brand/masthead.svg']) {
      const env = makeEnv();
      const asset = new Response('<svg/>', {
        headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' },
      });
      env.ASSETS.fetch.mockResolvedValue(asset);
      expect(await get(path, env)).toBe(asset);
      expect(env.ASSETS.fetch.mock.calls[0]?.[0].url).toBe(`${SITE}${path}`);
    }
  });
});

describe('worker status codes and cache behavior', () => {
  it.each([429, 500, 503])('returns a retryable page for API status %i', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status })));
    const response = await get('/es/article/temporal');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
    const html = await response.text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('<div id="root">');
    expect(html).not.toContain('noindex');
    expect(html).not.toContain('NewsArticle');
  });

  it('does not turn a failed request, a broken payload or missing API configuration into a 404', async () => {
    const put = vi.fn();
    vi.stubGlobal('caches', { default: { match: vi.fn(), put } });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(new Response('not-json'))
        .mockResolvedValueOnce(Response.json({ unexpected: true })),
    );
    for (const slug of ['offline', 'bad-json', 'schema']) {
      expect((await get(`/article/${slug}`)).status).toBe(503);
    }
    expect((await get('/article/story', { ...makeEnv(), API_BASE_URL: '' })).status).toBe(503);
    expect(put).not.toHaveBeenCalled();
  });

  it('keeps valid content when cache reads and writes fail', async () => {
    const match = vi.fn().mockRejectedValue(new Error('read'));
    const put = vi.fn().mockRejectedValue(new Error('write'));
    vi.stubGlobal('caches', { default: { match, put } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(apiArticle({ slug: 'live' }))));
    const response = await get('/article/live');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('NewsArticle');
    expect(put).toHaveBeenCalledOnce();
  });

  it.each(['/sitemap.xml', '/sitemap-news.xml', '/sitemap-articles-1.xml', '/es/feed.xml'])(
    'does not substitute an empty %s for an upstream outage',
    async (path) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
      const response = await get(path);
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it.each(['/es/author/desconocido', '/es/unknown', '/es/bad/path', '/es/tag/%E0%A4'])(
    'serves a localized 404 for a missing reader page %s',
    async (path) => {
      const response = await get(path);
      const html = await response.text();
      expect(response.status).toBe(404);
      expect(html).toContain('Página no encontrada');
      expect(html).toContain('name="robots" content="noindex"');
      expect(html).not.toContain('property="og:image"');
    },
  );

  it('returns the same status for HEAD and GET without a HEAD body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const response = await worker.fetch(
      new Request(`${SITE}/article/missing`, { method: 'HEAD' }),
      makeEnv(),
    );
    expect(response.status).toBe(404);
    expect(response.body).toBeNull();
  });

  it('preserves CMS, file and multi-segment reader routes', async () => {
    for (const path of [
      '/admin',
      '/admin/editor/123',
      '/assets/app.js',
      '/manifest.webmanifest',
      '/robots.txt',
    ]) {
      const env = makeEnv();
      expect((await get(path, env)).status).toBe(200);
      expect(env.ASSETS.fetch.mock.calls[0]?.[0].url).toBe(`${SITE}${path}`);
    }
    for (const path of [
      '/fr/advertise/start',
      '/es/advertise/dashboard',
      '/advertise/success',
      '/newsletter/confirm',
      '/es/newsletter/unsubscribe',
    ]) {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(`rel="canonical" href="${SITE}${path}"`);
    }
  });
});

describe('worker locale parsing', () => {
  it('home: English root emits all-edition hreflang and a bare canonical', async () => {
    const html = await (await get('/')).text();
    expect(html).toContain('<html lang="en"');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/" />`);
    expect(html).toContain(`hreflang="en" href="${SITE}/"`);
    expect(html).toContain(`hreflang="es" href="${SITE}/es"`);
    expect(html).toContain(`hreflang="fr" href="${SITE}/fr"`);
    expect(html).toContain(`hreflang="x-default" href="${SITE}/"`);
    expect(html).toContain('content="en_US"');
  });

  it('home: /es is the Spanish edition (lang, canonical, og:locale)', async () => {
    const html = await (await get('/es')).text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/es" />`);
    expect(html).toContain('content="es_ES"');
  });

  it('category: strips the /fr prefix before matching and localizes canonical', async () => {
    const html = await (await get('/fr/world')).text();
    expect(html).toContain('<html lang="fr"');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/fr/world" />`);
    expect(html).toContain(`hreflang="es" href="${SITE}/es/world"`);
    expect(html).toContain(`hreflang="x-default" href="${SITE}/world"`);
  });

  it('article: canonical is bound to the article language and gets self+x-default hreflang only', async () => {
    const env = makeEnv();
    const article = apiArticle({ slug: 'hola-mundo', title: 'Hola Mundo', language: 'es' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(article), { status: 200 })),
    );

    const html = await (await get('/es/article/hola-mundo', env)).text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/es/article/hola-mundo" />`);
    expect(html).toContain(`hreflang="es" href="${SITE}/es/article/hola-mundo"`);
    expect(html).toContain(`hreflang="x-default" href="${SITE}/es/article/hola-mundo"`);
    // No cross-language article alternates are fabricated.
    expect(html).not.toContain(`hreflang="fr"`);
    expect(html).not.toContain(`hreflang="en" href="${SITE}/article/hola-mundo"`);
    // The article is visible and readable even before JavaScript starts.
    expect(html).toContain('<div id="root"><header');
    expect(html).toContain('<article class="min-w-0">');
    expect(html).not.toContain('<article class="sr-only">');
    expect(html).toContain('>Hola Mundo</h1>');
    expect(html).toContain('<p>Texto.</p>');
    expect(html).toContain('<time datetime="2026-06-23T00:00:00.000Z">');
    expect(html).toContain('href="/es/world">Mundo</a>');
    // The app receives the article with the page instead of fetching it again.
    expect(html).toContain('<script type="application/json" id="gwj-article">');
    expect(html).toContain('"slug":"hola-mundo"');
  });

  it.each([
    ['Inés Valcárcel', '/es/author/ines-valcarcel'],
    ['Ines Valcarcel', null],
    ['Guest contributor', null],
  ])('links only exact staff names in the article JSON-LD for %s', async (author, path) => {
    const article = apiArticle({ slug: 'mercados', language: 'es', category: 'Markets', author });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(article))));
    const html = await (await get('/es/article/mercados')).text();
    const person = { '@type': 'Person', name: author, url: path ? SITE + path : undefined };
    expect(html).toContain(`"author":${JSON.stringify(person)}`);
  });

  it('preloads the hero rendition the page paints (same srcset and sizes)', async () => {
    const article = apiArticle({
      slug: 'pictured',
      seo: { ogImage: 'https://cdn.example.test/social-card.jpg' },
      heroImage: {
        url: 'https://cdn.example.test/hero.webp',
        alt: '',
        width: 1600,
        height: 1067,
        variants: [{ width: 800, url: 'https://cdn.example.test/hero.w800.webp' }],
      },
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(article))
        .mockResolvedValueOnce(Response.json(apiPage([article]))),
    );
    const html = await (await get('/article/pictured')).text();
    expect(html).toContain(
      '<link rel="preload" as="image" fetchpriority="high" href="https://cdn.example.test/hero.webp" imagesrcset="https://cdn.example.test/hero.w800.webp 800w, https://cdn.example.test/hero.webp 1600w" imagesizes="(min-width: 1024px) 760px, 100vw" />',
    );
    // The social card is for sharing, not painted: it is not preloaded.
    expect(html).not.toContain(
      'rel="preload" as="image" fetchpriority="high" href="https://cdn.example.test/social-card.jpg"',
    );
    expect(html).toContain(
      'property="og:image" content="https://cdn.example.test/social-card.jpg"',
    );
    expect(html).toContain(
      'name="twitter:image" content="https://cdn.example.test/social-card.jpg"',
    );
    expect(html).not.toContain('property="og:image:width"');
    expect(html).toContain(
      '<figure><img src="https://cdn.example.test/hero.webp" srcset="https://cdn.example.test/hero.w800.webp 800w, https://cdn.example.test/hero.webp 1600w" sizes="(min-width: 1024px) 760px, 100vw"',
    );
    expect(html).toContain('"image":["https://cdn.example.test/hero.webp"]');
    const feed = await (await get('/feed.xml')).text();
    expect(feed).toContain('<media:content url="https://cdn.example.test/hero.webp"');
    expect(feed).not.toContain('social-card.jpg');
  });

  it('only article pages load Subscribe with Google, in the edition language', async () => {
    const article = apiArticle({ slug: 'hola-mundo', title: 'Hola Mundo', language: 'es' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(article), { status: 200 })),
    );
    const articleHtml = await (await get('/es/article/hola-mundo')).text();
    expect(articleHtml).toContain('src="https://news.google.com/swg/js/v1/swg-basic.js"');
    expect(articleHtml).toContain('"clientOptions":{"theme":"light","lang":"es"}');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(apiPage([])), { status: 200 })),
    );
    expect(await (await get('/es')).text()).not.toContain('swg-basic.js');
  });

  it('article: wrong locale prefix 301-redirects to the canonical URL', async () => {
    const env = makeEnv();
    const article = apiArticle({ slug: 'hola-mundo', title: 'Hola Mundo', language: 'es' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(article), { status: 200 })),
    );

    // Spanish article requested under the English (bare) path.
    const res = await get('/article/hola-mundo', env);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`${SITE}/es/article/hola-mundo`);
  });

  it('legacy ?lang=es 301-redirects to the path-prefixed equivalent (params kept)', async () => {
    const res = await get('/world?lang=es&x=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`${SITE}/es/world?x=1`);
  });

  it('legacy ?lang=en 301-redirects to the bare path (param stripped)', async () => {
    const res = await get('/world?lang=en');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`${SITE}/world`);
  });

  it('sitemap.xml is an index of the pages, news and one article sitemap per API page', async () => {
    const env = makeEnv();
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [],
          pagination: { page: 1, limit: 50, total: 120, totalPages: 3 },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const xml = await (await get('/sitemap.xml', env)).text();
    expect(xml).toContain('<sitemapindex');
    expect(xml).toContain(`<loc>${SITE}/sitemap-pages.xml</loc>`);
    expect(xml).toContain(`<loc>${SITE}/sitemap-news.xml</loc>`);
    expect(xml).toContain(`<loc>${SITE}/sitemap-articles-3.xml</loc>`);
    expect(xml).not.toContain('sitemap-articles-4.xml');
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('sort=latest');
  });

  it('an article sitemap lists that page of articles under their own edition', async () => {
    const env = makeEnv();
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          apiPage([
            apiArticle({
              slug: 'hola',
              title: 'Hola',
              language: 'es',
              heroImage: {
                url: 'https://cdn.example.test/articles/report.webp?foo=1&bar=2',
                alt: 'Madrid',
              },
              seo: { ogImage: 'https://cdn.example.test/brand/share.jpg' },
            }),
            apiArticle({ id: 'b'.repeat(24), slug: 'hello', title: 'Hello' }),
          ]),
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const xml = await (await get('/sitemap-articles-2.xml', env)).text();
    expect(xml).toContain(`<loc>${SITE}/es/article/hola</loc>`);
    expect(xml).toContain(`<loc>${SITE}/article/hello</loc>`);
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain(
      '<image:image><image:loc>https://cdn.example.test/articles/report.webp?foo=1&amp;bar=2</image:loc></image:image>',
    );
    expect(xml.match(/<image:image>/g)).toHaveLength(1);
    expect(xml).not.toContain('brand/share.jpg');
    expect(xml).not.toContain('<news:');
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('page=2');
  });

  it('the pages sitemap lists every edition home, section and roster writer', async () => {
    const xml = await (await get('/sitemap-pages.xml')).text();
    expect(xml).toContain(`<loc>${SITE}/es/world</loc>`);
    for (const language of SUPPORTED_LANGUAGES) {
      const prefix = localePrefix(language);
      for (const writer of writersForEdition(language)) {
        const path = prefix + '/author/' + authorSlug(writer.name);
        expect(xml).toContain('<loc>' + SITE + path + '</loc>');
      }
    }
    expect(xml).not.toContain('/es/author/eleanor-vance');
    expect(xml).not.toContain('/fr/author/ines-valcarcel');
    expect(xml).not.toContain(SITE + '/author/ines-valcarcel');
    expect(xml).toContain(`<loc>${SITE}/es/corrections</loc>`);
    expect(xml).toContain(`<loc>${SITE}/fr/newsletters</loc>`);
    expect(xml).not.toContain('newsletter/confirm');
  });

  it('the news sitemap holds only the last 48 hours, with each story\u2019s language', async () => {
    const env = makeEnv();
    const now = Date.now();
    const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            apiPage([
              apiArticle({ slug: 'fresh', title: 'Fresh', language: 'es', publishedAt: iso(2) }),
              apiArticle({
                id: 'b'.repeat(24),
                slug: 'stale',
                title: 'Stale',
                publishedAt: iso(72),
              }),
            ]),
          ),
        ),
      ),
    );

    const xml = await (await get('/sitemap-news.xml', env)).text();
    expect(xml).toContain(`<loc>${SITE}/es/article/fresh</loc>`);
    expect(xml).toContain('<news:language>es</news:language>');
    expect(xml).not.toContain('stale');
  });

  it('feeds are per edition: language, self link, newest first from that edition only', async () => {
    const env = makeEnv();
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          apiPage([
            apiArticle({ slug: 'hello', title: 'Hello', language: 'en' }),
            apiArticle({ slug: 'oculto', title: 'Oculto', language: 'es', status: 'draft' }),
            apiArticle({ slug: 'hola', title: 'Hola', language: 'es' }),
          ]),
        ),
      )
      .mockResolvedValueOnce(Response.json(apiPage([])));
    vi.stubGlobal('fetch', fetchSpy);

    const xml = await (await get('/es/feed.xml', env)).text();
    expect(xml).toContain('<language>es</language>');
    expect(xml).toContain(`<atom:link href="${SITE}/es/feed.xml" rel="self"`);
    expect(xml).toContain(`<link>${SITE}/es/article/hola</link>`);
    expect(xml).not.toContain('hello');
    expect(xml).not.toContain('oculto');
    const requested = String(fetchSpy.mock.calls[0]?.[0]);
    expect(requested).toContain('language=es');
    expect(requested).toContain('sort=latest');

    const english = await (await get('/rss.xml', env)).text();
    expect(english).toContain('<language>en</language>');
  });

  it('an unknown article is a real 404 (noindex), not a soft 404', async () => {
    const env = makeEnv();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 404 })));
    const res = await get('/article/no-such-story', env);
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).not.toContain('property="og:image"');
  });

  it('an article declares its published editions as hreflang alternates (x-default: English)', async () => {
    const env = makeEnv();
    const article = apiArticle({
      slug: 'hola-mundo',
      title: 'Hola Mundo',
      language: 'es',
      translations: [
        { id: 'b'.repeat(24), language: 'en', slug: 'hello-world', status: 'published' },
        { id: 'c'.repeat(24), language: 'fr', slug: 'bonjour', status: 'draft' },
      ],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(article))));

    const html = await (await get('/es/article/hola-mundo', env)).text();
    expect(html).toContain(`hreflang="es" href="${SITE}/es/article/hola-mundo"`);
    expect(html).toContain(`hreflang="en" href="${SITE}/article/hello-world"`);
    expect(html).toContain(`hreflang="x-default" href="${SITE}/article/hello-world"`);
    // A draft edition is not an alternate.
    expect(html).not.toContain('hreflang="fr"');
  });

  it('article JSON-LD carries a breadcrumb and the published corrections', async () => {
    const env = makeEnv();
    const article = apiArticle({
      slug: 'vote',
      title: 'Vote set for Wednesday',
      category: 'Politics',
      corrections: [
        { at: '2026-06-24T10:00:00.000Z', text: 'An earlier version misstated the day.' },
      ],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(article))));

    const html = await (await get('/article/vote', env)).text();
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain(`"item":"${SITE}/politics"`);
    expect(html).toContain(
      '"correction":[{"@type":"CorrectionComment","text":"An earlier version misstated the day.","datePublished":"2026-06-24T10:00:00.000Z"}]',
    );
  });

  it('section and writer pages are titled in the edition language, writers by name', async () => {
    expect(await (await get('/es/world')).text()).toContain(
      '<title>Mundo — The Global World Journal</title>',
    );
    expect(await (await get('/author/eleanor-vance')).text()).toContain(
      '<title>Eleanor Vance, Senior Markets Correspondent — The Global World Journal</title>',
    );
    expect(await (await get('/fr/author/eleanor-vance')).text()).toContain(
      '<title>Eleanor Vance, Correspondant senior marchés — The Global World Journal</title>',
    );
  });

  it.each(['/es/author/eleanor-vance', '/author/ines-valcarcel', '/fr/author/ines-valcarcel'])(
    'returns 404 without a redirect for a writer outside the edition at %s',
    async (path) => {
      const response = await get(path + '?ref=newsletter');
      expect(response.status).toBe(404);
      expect(response.headers.has('location')).toBe(false);
      expect(await response.text()).toContain('name="robots" content="noindex"');
    },
  );

  it('publishes canonical and alternate links only for the same writer', async () => {
    for (const [slug, languages] of [
      ['ines-valcarcel', ['es']],
      ['eleanor-vance', ['en', 'fr']],
      ['lucia-ferrer', ['en', 'es', 'fr']],
    ] as const) {
      const path = '/author/' + slug;
      for (const language of languages) {
        const url = localePrefix(language) + path;
        const response = await get(url);
        expect(response.status).toBe(200);
        const html = await response.text();
        expect(html).toContain(`<link rel="canonical" href="${SITE}${url}"`);
        for (const other of languages) {
          expect(html).toContain(`hreflang="${other}" href="${SITE}${localePrefix(other)}${path}"`);
        }
        const fallback = localePrefix(languages[0]) + path;
        expect(html).toContain(`hreflang="x-default" href="${SITE}${fallback}"`);
        expect(html.match(/hreflang=/g)).toHaveLength(languages.length + 1);
      }
    }
  });

  it('home, search, tag and footer pages carry the edition title and description', async () => {
    const home = await (await get('/es')).text();
    expect(home).toContain('<title>The Global World Journal — Mundo, Negocios,');
    expect(home).toContain('noticias de última hora');
    expect(await (await get('/fr/search')).text()).toContain(
      '<title>Rechercher — The Global World Journal</title>',
    );
    const tag = await (await get('/es/tag/energia')).text();
    expect(tag).toContain('<title>Noticias sobre «energia» — The Global World Journal</title>');
    expect(tag).toContain(`<link rel="canonical" href="${SITE}/es/tag/energia" />`);
    const about = await (await get('/fr/about')).text();
    expect(about).toContain('<title>À propos — The Global World Journal</title>');
    expect(about).toContain('<html lang="fr"');
    expect(await (await get('/about')).text()).toContain(
      '<title>About Us — The Global World Journal</title>',
    );
  });

  it('the RSS feed describes itself in the edition language', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(apiPage([])))));
    const feed = await (await get('/fr/feed.xml')).text();
    expect(feed).toContain('<description>L’actualité en direct');
    expect(feed).toContain('<language>fr</language>');
    expect(feed).toContain(`<image><url>${SITE}/favicon.png</url>`);
    expect(feed).toContain(`<link>${SITE}/fr</link><width>64</width><height>64</height></image>`);
  });

  it('pages allow large image previews; search results are never indexed', async () => {
    expect(await (await get('/')).text()).toContain(
      '<meta name="robots" content="max-image-preview:large" />',
    );
    expect(await (await get('/search')).text()).toContain(
      '<meta name="robots" content="noindex, follow" />',
    );
  });
});

describe('Reader library', () => {
  it.each(SUPPORTED_LANGUAGES)(
    'serves %s without indexing or fetching personal data',
    async (lang) => {
      const response = await get(`${localePrefix(lang)}/library`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('name="robots" content="noindex"');
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
