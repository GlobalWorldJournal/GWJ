/**
 * Cache validated API data only. Pages are rendered against the current SPA
 * shell so a deployment never leaves pages pointing at bundles that disappeared.
 */
export const API_CACHE_TTL_SECONDS = 60;

/** Cloudflare's default cache; absent outside the Workers runtime (e.g. tests). */
function edgeCache(): Cache | null {
  const storage = globalThis.caches as (CacheStorage & { default?: Cache }) | undefined;
  return storage?.default ?? null;
}

interface Schema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

export type ApiResult<T> = { status: 200; data: T } | { status: 404 | 503 };

/** Only an explicit upstream 404 proves absence. Cache failures must never hide a story. */
export async function fetchJson<T>(
  url: string,
  signal: AbortSignal,
  schema: Schema<T>,
): Promise<ApiResult<T>> {
  const cache = edgeCache();
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit?.ok) {
        const parsed = schema.safeParse(await hit.json());
        if (parsed.success) return { status: 200, data: parsed.data };
      }
    } catch {
      // A damaged entry or unavailable edge cache falls through to the API.
    }
  }

  try {
    const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
    if (response.status === 404) return { status: 404 };
    if (!response.ok) return { status: 503 };
    const body = await response.text();
    const parsed = schema.safeParse(JSON.parse(body));
    if (!parsed.success) return { status: 503 };
    if (cache) {
      try {
        await cache.put(
          url,
          new Response(body, {
            headers: {
              'content-type': 'application/json',
              'cache-control': `public, max-age=${API_CACHE_TTL_SECONDS}`,
            },
          }),
        );
      } catch {
        // The validated response is still usable if the cache refuses a write.
      }
    }
    return { status: 200, data: parsed.data };
  } catch {
    // A network failure or a malformed API response warrants a retry.
    return { status: 503 };
  }
}
