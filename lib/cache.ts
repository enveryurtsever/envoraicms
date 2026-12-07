import { unstable_cache } from "next/cache";

type CacheOptions = {
  revalidate?: number | false;
  tags?: string[];
};

/**
 * Wraps Next.js `unstable_cache` so callers in standalone worker/CLI processes
 * (where Next's `__incrementalCache` is not initialized) fall back directly to
 * the underlying query instead of throwing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function safeUnstableCache<T extends (...args: any[]) => Promise<any>>(
  fn: T,
  keyParts?: string[],
  options?: CacheOptions,
): T {
  const cached = unstable_cache(fn, keyParts, options);
  return ((...args: Parameters<T>) => {
    if ((globalThis as { __incrementalCache?: unknown }).__incrementalCache) {
      return cached(...args);
    }
    return fn(...args);
  }) as T;
}
