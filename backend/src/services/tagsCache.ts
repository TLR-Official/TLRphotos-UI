/**
 * @file tagsCache.ts
 * @description 标签聚合结果的进程内 TTL 缓存（V4.16.8）。
 *
 * 背景：`GET /api/photos/tags` 原先每次请求都 `SELECT tags FROM photos
 * WHERE status='approved'` 全表拉取后在 Node 内解析聚合，且没有限速。
 * 标签集合的变化频率极低（仅审核通过 / 删除 / 改标签时变化），属于典型的
 * 「读极多、写极少」数据，适合加短 TTL 缓存。
 *
 * 设计要点：
 *  - 缓存键区分 `with_counts` 的两种返回形态，互不干扰；
 *  - TTL 60s 兜底，即使写路径漏了失效调用，最多滞后一分钟；
 *  - 写路径（审核通过 / 驳回 / 删除 / 改标签）调用 `invalidateTagsCache()`
 *    立即失效，保证统计不滞后于实际数据；
 *  - 独立成模块，避免 routes/photos.ts 与 routes/admin.ts 之间产生循环依赖。
 *
 * 注意：这是**进程内**缓存。若将来部署多实例，各实例缓存可能短暂不一致；
 * 当前为单进程 systemd 部署，不构成问题。如改为多实例，应换成 Redis 或去掉缓存。
 */

interface CacheEntry {
  at: number;
  data: unknown;
}

/** 缓存 TTL：60 秒 */
const TTL_MS = 60_000;

const cache = new Map<string, CacheEntry>();

/**
 * 读取缓存。
 * @param key 缓存键（'plain' | 'counts'）
 * @returns 命中且未过期时返回数据，否则返回 null
 */
export function getTagsCache<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

/**
 * 写入缓存。
 * @param key 缓存键
 * @param data 要缓存的聚合结果
 */
export function setTagsCache(key: string, data: unknown): void {
  cache.set(key, { at: Date.now(), data });
}

/**
 * 主动失效全部标签缓存。
 * 照片审核通过 / 驳回 / 召回 / 删除 / 修改标签后应调用，
 * 保证标签统计不会滞后于实际数据。
 */
export function invalidateTagsCache(): void {
  cache.clear();
}
