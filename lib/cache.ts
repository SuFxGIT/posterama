// lib/cache.ts — server-only

import { and, eq, gt, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { apiCache, apiCacheStats } from "@/lib/schema"

// Registry of all named caches — add entries here when adding new external API caches
export const CACHE_REGISTRY: Record<string, { label: string; ttl: string }> = {
  tmdb: { label: "TMDB API", ttl: "Search 1h · Details & Find 24h" },
}

export type CacheStats = {
  name: string
  label: string
  ttl: string
  hits: number
  misses: number
  totalKeys: number
  sizeBytes: number
}

export function cacheGet(cacheName: string, key: string): unknown | null {
  const row = db
    .select()
    .from(apiCache)
    .where(
      and(
        eq(apiCache.cacheName, cacheName),
        eq(apiCache.key, key),
        gt(apiCache.expiresAt, Date.now())
      )
    )
    .get()

  if (row) {
    db.insert(apiCacheStats)
      .values({ name: cacheName, hits: 1, misses: 0 })
      .onConflictDoUpdate({
        target: apiCacheStats.name,
        set: { hits: sql`${apiCacheStats.hits} + 1` },
      })
      .run()
    return JSON.parse(row.data) as unknown
  }

  db.insert(apiCacheStats)
    .values({ name: cacheName, hits: 0, misses: 1 })
    .onConflictDoUpdate({
      target: apiCacheStats.name,
      set: { misses: sql`${apiCacheStats.misses} + 1` },
    })
    .run()
  return null
}

export function cacheSet(
  cacheName: string,
  key: string,
  data: unknown,
  ttlMs: number
): void {
  const serialized = JSON.stringify(data)
  const expiresAt = Date.now() + ttlMs
  db.insert(apiCache)
    .values({ cacheName, key, data: serialized, expiresAt })
    .onConflictDoUpdate({
      target: [apiCache.cacheName, apiCache.key],
      set: { data: serialized, expiresAt },
    })
    .run()
}

export function cacheFlush(cacheName: string): number {
  const result = db.delete(apiCache).where(eq(apiCache.cacheName, cacheName)).run()
  db.update(apiCacheStats)
    .set({ hits: 0, misses: 0 })
    .where(eq(apiCacheStats.name, cacheName))
    .run()
  return result.changes
}

export function getAllCacheStats(): CacheStats[] {
  return Object.entries(CACHE_REGISTRY).map(([name, config]) => {
    const stats = db
      .select()
      .from(apiCacheStats)
      .where(eq(apiCacheStats.name, name))
      .get()

    const keyStats = db
      .select({
        totalKeys: sql<number>`COUNT(*)`,
        sizeBytes: sql<number>`COALESCE(SUM(LENGTH(${apiCache.data})), 0)`,
      })
      .from(apiCache)
      .where(eq(apiCache.cacheName, name))
      .get()

    return {
      name,
      label: config.label,
      ttl: config.ttl,
      hits: stats?.hits ?? 0,
      misses: stats?.misses ?? 0,
      totalKeys: keyStats?.totalKeys ?? 0,
      sizeBytes: keyStats?.sizeBytes ?? 0,
    }
  })
}
