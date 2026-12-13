/**
 * @file 基于 IndexedDB 的 LRU 图片缓存服务
 * @description
 *  用于缓存图片资源，减少网络请求并加速图片渲染。
 *  核心功能：
 *   1. 使用 IndexedDB 存储 Blob 数据，支持大容量缓存（默认 500MB）。
 *   2. LRU（Least Recently Used）淘汰算法：容量超限时清理最久未访问的条目。
 *   3. 全异步操作，不阻塞主线程。
 *   4. 命中率、大小等指标统计，并持久化到 IndexedDB。
 *   5. 增量缓存：仅在未命中时才写入，避免重复存储。
 *   6. IndexedDB 不可用时自动降级为直接返回原始 URL。
 */

const DB_NAME = 'TLRphotosImageCache';
const DB_VERSION = 1;
const STORE_NAME = 'images';
const META_STORE = 'meta';

// 默认最大缓存容量 500MB
const DEFAULT_MAX_SIZE = 500 * 1024 * 1024;
// 单次清理时额外多清理的比例，避免频繁触发清理
const EVICT_EXTRA_RATIO = 0.1;

export interface CacheMeta {
  totalSize: number;
  totalEntries: number;
  hits: number;
  misses: number;
}

export interface CacheEntry {
  url: string;           // 原始 URL 作为 key
  blob: Blob;            // 图片二进制数据
  size: number;          // 数据大小（字节）
  contentType: string;   // MIME 类型
  createdAt: number;     // 创建时间戳
  lastAccessedAt: number;// 最后访问时间戳
  accessCount: number;   // 访问次数
}

export interface CacheStats {
  size: number;          // 当前缓存大小（字节）
  entries: number;       // 缓存条目数
  maxSize: number;       // 最大容量
  hits: number;          // 命中次数
  misses: number;        // 未命中次数
  hitRate: number;       // 命中率
}

let dbInstance: IDBDatabase | null = null;
let maxCacheSize = DEFAULT_MAX_SIZE;

// 指标统计（内存中维护，避免频繁读 IndexedDB）
let statsHits = 0;
let statsMisses = 0;

/**
 * 打开 / 获取 IndexedDB 连接（单例）
 * @returns IDBDatabase 实例
 */
function openDB(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // 图片存储：以 URL 为 key
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'url' });
        store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        store.createIndex('size', 'size', { unique: false });
      }

      // 元数据存储
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
  });
}

/**
 * 从 meta store 读取值
 * @template T - 值的类型
 * @param key - 元数据键名
 * @returns 值（不存在时为 null）
 */
async function getMeta<T>(key: string): Promise<T | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const store = tx.objectStore(META_STORE);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result?.value ?? null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * 写入 meta store
 * @param key - 元数据键名
 * @param value - 元数据值
 */
async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite');
    const store = tx.objectStore(META_STORE);
    store.put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 初始化：从 IndexedDB 恢复 hits / misses 指标统计
 */
async function initStats(): Promise<void> {
  const [hits, misses] = await Promise.all([
    getMeta<number>('hits'),
    getMeta<number>('misses'),
  ]);
  statsHits = hits ?? 0;
  statsMisses = misses ?? 0;
}

// 延迟初始化 Promise（单例，避免重复初始化）
let initPromise: Promise<void> | null = null;
/**
 * 确保指标统计已从 IndexedDB 恢复（仅初始化一次）
 */
function ensureInit(): Promise<void> {
  if (!initPromise) {
    initPromise = initStats().catch(() => {
      // IndexedDB 不可用时静默失败
    });
  }
  return initPromise;
}

/**
 * 持久化指标到 IndexedDB（节流：2s 内多次调用合并为一次写入）
 */
let saveStatsTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveStats(): void {
  if (saveStatsTimer) clearTimeout(saveStatsTimer);
  saveStatsTimer = setTimeout(() => {
    Promise.all([setMeta('hits', statsHits), setMeta('misses', statsMisses)]).catch(() => {});
  }, 2000);
}

/**
 * 获取缓存总大小和条目数
 *
 * V4.17.2 性能修复：原实现用 `store.getAll()` 把**所有图片 Blob** 读进内存再求和。
 * 该函数在每次 put 成功后被 evictIfNeeded() 调用，于是首次浏览画廊（N 张新图）
 * 会触发 N 次全量读取，合计 O(N²) 字节搬运，并产生几十~几百 MB 的临时内存峰值，
 * 表现为页面卡顿、IDB 队列拥塞，低端机甚至 OOM。
 *
 * 现改为：优先读 META_STORE 中增量维护的 totalSize / totalEntries（O(1)）；
 * 仅当元数据缺失（首次使用或旧版本升级）时才回退到一次全量扫描并写回元数据。
 *
 * @returns { size: 字节总数; entries: 条目数 }
 */
async function getCacheSize(): Promise<{ size: number; entries: number }> {
  // 快路径：读取增量维护的元数据
  const [metaSize, metaEntries] = await Promise.all([
    getMeta<number>('totalSize'),
    getMeta<number>('totalEntries'),
  ]);
  if (typeof metaSize === 'number' && typeof metaEntries === 'number') {
    return { size: metaSize, entries: metaEntries };
  }

  // 慢路径（仅首次）：全量扫描一次并回填元数据，此后走快路径
  const db = await openDB();
  const scanned = await new Promise<{ size: number; entries: number }>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const all = req.result as CacheEntry[];
      resolve({ size: all.reduce((sum, e) => sum + e.size, 0), entries: all.length });
    };
    req.onerror = () => reject(req.error);
  });

  await Promise.all([
    setMeta('totalSize', scanned.size),
    setMeta('totalEntries', scanned.entries),
  ]);
  return scanned;
}

/**
 * 增量调整缓存总量元数据。
 * @param deltaSize 字节变化量（新增为正，删除为负）
 * @param deltaEntries 条目变化量
 */
async function adjustCacheTotals(deltaSize: number, deltaEntries: number): Promise<void> {
  const [curSize, curEntries] = await Promise.all([
    getMeta<number>('totalSize'),
    getMeta<number>('totalEntries'),
  ]);
  await Promise.all([
    setMeta('totalSize', Math.max(0, (curSize ?? 0) + deltaSize)),
    setMeta('totalEntries', Math.max(0, (curEntries ?? 0) + deltaEntries)),
  ]);
}

/**
 * LRU 淘汰：清理最久未访问的条目，直到总大小低于阈值
 * @description 通过 lastAccessedAt 索引升序遍历，按访问时间从旧到新逐条删除，
 *  直至释放的空间达到 needToFree。目标大小额外下调 EVICT_EXTRA_RATIO，避免频繁触发清理。
 *  删除时同步递减增量维护的总量元数据。
 */
async function evictIfNeeded(): Promise<void> {
  const { size } = await getCacheSize();
  if (size <= maxCacheSize) return;

  const db = await openDB();
  // 目标大小：上限减去额外比例，留出缓冲空间
  const targetSize = maxCacheSize * (1 - EVICT_EXTRA_RATIO);
  const needToFree = size - targetSize;

  const evicted = await new Promise<{ freed: number; count: number }>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('lastAccessedAt');
    const cursorReq = index.openCursor();

    let freedSize = 0;
    let count = 0;

    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || freedSize >= needToFree) {
        return;
      }

      const entry = cursor.value as CacheEntry;
      freedSize += entry.size;
      count += 1;
      cursor.delete();
      cursor.continue();
    };

    cursorReq.onerror = () => reject(cursorReq.error);
    tx.oncomplete = () => resolve({ freed: freedSize, count });
    tx.onerror = () => reject(tx.error);
  });

  // 同步元数据，避免下次仍按旧总量判断
  if (evicted.count > 0) {
    await adjustCacheTotals(-evicted.freed, -evicted.count);
  }
}

// ============ 公共 API ============

/**
 * 从缓存获取图片，如果未命中则从网络获取并缓存
 * @param url 图片 URL
 * @param headers 可选的自定义请求头（如管理员 Authorization），携带时不走缓存
 * @returns ObjectURL（调用方负责 revokeObjectURL）或原始 URL（降级）
 */
export async function getCachedImage(url: string, headers?: Record<string, string>): Promise<string> {
  await ensureInit();

  // 携带自定义请求头时跳过缓存读写，避免凭据相关的图片被缓存后绕过后端鉴权
  const useCache = !headers;

  try {
    if (useCache) {
      const db = await openDB();

      // 1. 尝试从缓存读取
      const cached = await new Promise<CacheEntry | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(url);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });

      if (cached) {
        // 命中：更新访问时间
        cached.lastAccessedAt = Date.now();
        cached.accessCount++;

        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(cached);
        tx.oncomplete = () => {};
        tx.onerror = () => {};

        statsHits++;
        scheduleSaveStats();
        return URL.createObjectURL(cached.blob);
      }

      // 2. 未命中：从网络获取
      statsMisses++;
      scheduleSaveStats();

      const response = await fetch(url);
      if (!response.ok) {
        // 网络失败时返回原始 URL 作为降级
        return url;
      }

      const blob = await response.blob();
      const contentType = blob.type || 'image/jpeg';
      const size = blob.size;

      // V4.17.2 修复：不要把后端占位图写入持久缓存。
      //
      // 后端在 OSS 瞬时抖动 / 图片仍在异步处理 / 代理超时时，会以 HTTP 200
      // 返回一个 SVG 占位图（sendPlaceholderImage）。原实现只要 response.ok
      // 就写入 IndexedDB，于是该 URL 的占位图被永久缓存 ——
      // 此后所有用户看到「图片暂不可用」，只有手动清缓存或 LRU 淘汰才恢复。
      // 这里对 SVG 直接返回不缓存，让下次访问重新尝试真实图片。
      if (contentType.includes('svg')) {
        return URL.createObjectURL(blob);
      }

      // 3. 存入缓存（增量缓存：仅当图片不在缓存中时才存储）
      const entry: CacheEntry = {
        url,
        blob,
        size,
        contentType,
        createdAt: Date.now(),
        lastAccessedAt: Date.now(),
        accessCount: 1,
      };

      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => {
        // 4. 增量更新总量元数据（O(1)），再异步执行 LRU 淘汰
        adjustCacheTotals(size, 1)
          .catch(() => {})
          .finally(() => evictIfNeeded().catch(() => {}));
      };
      tx.onerror = () => {};

      return URL.createObjectURL(blob);
    } else {
      // 携带请求头模式：直接从网络获取，不读写缓存
      const response = await fetch(url, { headers });
      if (!response.ok) {
        return url;
      }
      const blob = await response.blob();
      return URL.createObjectURL(blob);
    }
  } catch {
    // IndexedDB 不可用或任何错误，降级为直接使用原始 URL
    return url;
  }
}

/**
 * 预加载图片到缓存（不返回 ObjectURL，仅写入缓存）
 * @param url - 图片 URL
 * @param headers - 可选的自定义请求头，携带时不写入缓存
 */
export async function preloadImage(url: string, headers?: Record<string, string>): Promise<void> {
  // 携带自定义请求头时不预加载到缓存
  if (headers) return;

  await ensureInit();

  try {
    const db = await openDB();

    // 检查是否已存在
    const existing = await new Promise<CacheEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(url);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });

    if (existing) {
      return; // 已缓存，跳过
    }

    const response = await fetch(url);
    if (!response.ok) return;

    const blob = await response.blob();
    const entry: CacheEntry = {
      url,
      blob,
      size: blob.size,
      contentType: blob.type || 'image/jpeg',
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 0,
    };

    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => evictIfNeeded().catch(() => {});
  } catch {
    // 静默失败
  }
}

/**
 * 批量预加载
 * @param urls - 图片 URL 列表
 * @description 按 CONCURRENCY 大小分块并发执行，避免浏览器连接数耗尽
 */
export async function preloadImages(urls: string[]): Promise<void> {
  // 限制并发数，避免浏览器连接数耗尽
  const CONCURRENCY = 6;
  const chunks: string[][] = [];
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    chunks.push(urls.slice(i, i + CONCURRENCY));
  }

  for (const chunk of chunks) {
    await Promise.allSettled(chunk.map((url) => preloadImage(url)));
  }
}

/**
 * 清除全部缓存（含图片数据与指标统计）
 */
export async function clearCache(): Promise<void> {
  await ensureInit();

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.objectStore(META_STORE).clear();
    tx.oncomplete = () => {
      statsHits = 0;
      statsMisses = 0;
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 获取缓存统计信息
 * @returns CacheStats（含大小、条目数、命中率等）
 */
export async function getCacheStats(): Promise<CacheStats> {
  await ensureInit();

  try {
    const { size, entries } = await getCacheSize();
    const total = statsHits + statsMisses;
    return {
      size,
      entries,
      maxSize: maxCacheSize,
      hits: statsHits,
      misses: statsMisses,
      hitRate: total > 0 ? statsHits / total : 0,
    };
  } catch {
    return {
      size: 0,
      entries: 0,
      maxSize: maxCacheSize,
      hits: statsHits,
      misses: statsMisses,
      hitRate: 0,
    };
  }
}

/**
 * 设置最大缓存容量
 * @param size - 最大容量（字节）
 * @description 设置后异步触发一次 LRU 清理
 */
export function setMaxCacheSize(size: number): void {
  maxCacheSize = size;
  // 异步触发清理
  evictIfNeeded().catch(() => {});
}

/**
 * 格式化字节数为可读字符串
 * @param bytes - 字节数
 * @returns 形如 "1.23 MB" 的字符串
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}
