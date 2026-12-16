/**
 * Lightweight in-memory TTL query cache + in-flight request deduplication
 * for Xoffice Supabase queries and Storage directory lookups.
 */

const cacheStore = new Map();
const inFlightRequests = new Map();
const MAX_CACHE_ENTRIES = 150;

function evictExpiredAndOldest() {
    const now = Date.now();
    for (const [key, entry] of cacheStore.entries()) {
        if (entry.expiresAt <= now) {
            cacheStore.delete(key);
        }
    }
    while (cacheStore.size > MAX_CACHE_ENTRIES) {
        const oldestKey = cacheStore.keys().next().value;
        if (oldestKey === undefined) break;
        cacheStore.delete(oldestKey);
    }
}

/**
 * Execute fetcher with TTL caching and concurrent in-flight promise deduplication.
 */
export async function cachedFetch(key, fetcher, { ttlMs = 30000, forceRefresh = false } = {}) {
    if (!key || typeof fetcher !== 'function') {
        return typeof fetcher === 'function' ? fetcher() : null;
    }

    const now = Date.now();
    if (!forceRefresh) {
        const cached = cacheStore.get(key);
        if (cached && cached.expiresAt > now) {
            return cached.value;
        }
    }

    if (inFlightRequests.has(key)) {
        return inFlightRequests.get(key);
    }

    const promise = (async () => {
        try {
            const value = await fetcher();
            cacheStore.set(key, {
                value,
                cachedAt: Date.now(),
                expiresAt: Date.now() + Math.max(0, ttlMs),
            });
            evictExpiredAndOldest();
            return value;
        } finally {
            inFlightRequests.delete(key);
        }
    })();

    inFlightRequests.set(key, promise);
    return promise;
}

/**
 * Invalidate exact cache entry or all entries matching a key prefix.
 */
export function invalidateCache(keyOrPrefix) {
    if (!keyOrPrefix) return;
    for (const key of Array.from(cacheStore.keys())) {
        if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
            cacheStore.delete(key);
        }
    }
}

/**
 * Clear the entire client query cache (e.g. on logout).
 */
export function clearAllCache() {
    cacheStore.clear();
    inFlightRequests.clear();
}

/**
 * Return cache entry count & active in-flight request count for diagnostics.
 */
export function getCacheStats() {
    return {
        entries: cacheStore.size,
        inFlight: inFlightRequests.size,
    };
}
