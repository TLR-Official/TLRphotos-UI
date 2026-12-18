/**
 * @file photos.ts
 * @description 照片业务路由模块。
 *              提供照片上传（直传 + 预签名两种方式）、搜索、列表、详情、
 *              点赞、浏览量统计、OSS 图片代理、删除等接口。
 *              所有图片 URL 通过代理服务返回，避免暴露 OSS 直链。
 */
import express from 'express';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { db, withTransaction } from '../db';
import { generatePresignedUploadUrl, getFileUrl, deleteFromOSS, objectExists } from '../services/ossService';
import { processImage, uploadProcessedImages, WatermarkConfig, disposeProcessedBuffers } from '../services/imageService';
import {
  createPhotoTask,
  isAsyncProcessingEnabled,
  processPhotoTaskNow,
} from '../services/photoProcessService';
import { lookupAircraft } from '../services/aircraftLookupService';
import { getProxyUrl, escapeLikePattern } from '../utils/url';
import { parsePhotoTags } from '../utils/photoTags';
import { getTagsCache, setTagsCache, invalidateTagsCache } from '../services/tagsCache';
import { getOptionalUserId } from '../utils/optionalAuth';
import { parsePagination } from '../utils/pagination';
import { formatLocalDateTime } from '../utils/datetime';
import { verifyAdminToken } from '../services/adminService';
import { loadAuthUser } from '../services/authService';
import { ensureHumanVerified } from '../services/verificationService';
import { memoryManager } from '../services/memoryManager';
import { requireAuth } from '../middleware/requireAuth';
import { requireVerifiedEmail } from '../middleware/requireVerifiedEmail';
import { createRateLimiter } from '../middleware/rateLimit';
import { createConcurrencyGate } from '../middleware/loadGuard';
import { createUploadTimeout } from '../middleware/uploadTimeout';
import { recordOutcome } from '../services/metricsService';
import { createNotification } from '../services/notificationService';
import { checkPenaltyCap } from '../services/penaltyService';

const router = express.Router();

// V1.10.1：公开读取（搜索/列表/详情）按 IP 限速 120 次/分，抑制批量枚举
const photoReadLimiter = createRateLimiter({ max: 120, message: '浏览过于频繁，请稍后再试' });

// V4.9.0：上传入口保护（2 核 / 3.5GB 单机，sharp 处理为 CPU + 内存密集型）
// - IP 限流：预签名/完成回调/直传三种入口按 IP 10 次/分；
// - 用户限流：登录用户直传 5 次/分（认证后按 userId 计数）；
// - 并发闸门：同时在途直传最多 2 个（UPLOAD_MAX_CONCURRENCY 可调），超限 503 不排队；
// - 动态超时：按 Content-Length 体积放宽，避免大图被固定 120s 误杀。
const uploadMetaLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: '上传请求过于频繁，请稍后再试',
});
const uploadUserLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 5,
  keyFn: (req) => `user:${req.authUser?.id ?? 'anonymous'}`,
  message: '上传次数过多，请稍后再试',
});
const uploadGate = createConcurrencyGate({
  max: Number(process.env.UPLOAD_MAX_CONCURRENCY) || 2,
  code: 'UPLOAD_BUSY',
  message: '图片处理繁忙，请稍后重试',
  retryAfterSeconds: 10,
  onReject: () => recordOutcome('upload', 503, 0),
});
const uploadTimeout = createUploadTimeout();

// JWT 密钥：用于校验上传/删除接口的 Bearer Token
const JWT_SECRET = process.env.JWT_SECRET || '';

/**
 * 浏览去重窗口：24 小时（毫秒）。
 * 同一 viewerKey 在窗口内对同一照片的多次访问只计 1 次有效浏览。
 */
const VIEW_DEDUP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * 飞机注册号格式：2-20 位大写字母/数字/连字符，须以字母或数字开头（如 B-1234、N123AB、9H-ABC）。
 * 上传时统一 trim + 转大写后落库，检索按归一化值匹配。
 */
const REGISTRATION_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

/**
 * 归一化并校验飞机注册号。
 * @returns 合法时返回归一化（大写）注册号；非法/为空返回 null
 */
function normalizeRegistrationNumber(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim().toUpperCase();
  // V4.11：N/A 表示「确认无注册号」，与留空（未填写）区分
  if (value === 'N/A') return 'N/A';
  return REGISTRATION_PATTERN.test(value) ? value : null;
}

/** is_hot 意愿标记入参归一化：接受 true/'true'/'1'/1，其余视为未勾选 */
function normalizeIsHot(input: unknown): number {
  return input === true || input === 'true' || input === '1' || input === 1 ? 1 : 0;
}

/**
 * 将注册号识别结果合并进结构化标签 structured_tags（V4.6.2）。
 * 仅当用户未手动填写对应字段（值为空）时才写入识别结果，避免覆盖用户输入。
 * @param structuredTagsJson 已过滤敏感词的 structured_tags JSON 字符串
 * @param aircraftInfo 注册号识别结果（可能为 null）
 * @returns 合并后的 structured_tags JSON 字符串
 */
function mergeAircraftInfoIntoTags(
  structuredTagsJson: string,
  aircraftInfo: { aircraftType?: string; airline?: string } | null,
): string {
  if (!aircraftInfo || (!aircraftInfo.aircraftType && !aircraftInfo.airline)) {
    return structuredTagsJson;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(structuredTagsJson || '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) parsed = {};
  } catch {
    parsed = {};
  }
  let changed = false;
  if (aircraftInfo.aircraftType && !parsed['机型']) {
    parsed['机型'] = aircraftInfo.aircraftType;
    changed = true;
  }
  if (aircraftInfo.airline && !parsed['航司']) {
    parsed['航司'] = aircraftInfo.airline;
    changed = true;
  }
  return changed ? JSON.stringify(parsed) : structuredTagsJson;
}

/**
 * 上传禁令校验（V4.1.0 处罚分级）：检查用户活跃 L2 处罚的 capabilities 快照是否封禁 upload 能力
 * （expires_at 过期或已撤销的记录自动失效）。命中禁令返回 403 响应负载
 * （code=UPLOAD_BANNED，message 含解禁时间 YYYY-MM-DD HH:mm，取自 penalty.expires_at）；
 * 未命中或未处罚返回 null。三条上传路径（direct /upload、/upload/presigned、
 * /upload/complete）在认证后统一调用本 helper。
 */
async function checkUploadBan(
  userId: string
): Promise<{ status: number; payload: Record<string, unknown> } | null> {
  const { banned, penalty } = await checkPenaltyCap(userId, 'upload');
  if (!banned || !penalty?.expires_at) return null;

  const untilMs = Date.parse(penalty.expires_at);
  if (!Number.isFinite(untilMs) || untilMs <= Date.now()) return null;

  // 解禁时间格式化为本地时区 YYYY-MM-DD HH:mm
  const formatted = formatLocalDateTime(untilMs);
  return {
    status: 403,
    payload: {
      success: false,
      code: 'UPLOAD_BANNED',
      message: `您的账号已被限制上传至 ${formatted}，在此期间无法上传新作品`,
    },
  };
}

/**
 * 下载通知去重缓存（V4.0.0）：key 为 `${photoId}:${viewerId}`，value 为最近一次通知时间戳。
 * 同一 (照片, 下载人) 24 小时内只向照片所有者发送一次下载通知；
 * 进程内存态，重启后窗口重置（可接受，避免为去重建表）。条目超量时惰性清理过期项。
 */
const DOWNLOAD_NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;
const downloadNotifiedMap = new Map<string, number>();

function shouldNotifyDownload(photoId: string, viewerId: string): boolean {
  const key = `${photoId}:${viewerId}`;
  const last = downloadNotifiedMap.get(key);
  const now = Date.now();
  if (last !== undefined && now - last < DOWNLOAD_NOTIFY_WINDOW_MS) {
    return false;
  }
  downloadNotifiedMap.set(key, now);
  // 惰性清理：超过 1 万条时移除已过期条目，防止 Map 无限膨胀
  if (downloadNotifiedMap.size > 10000) {
    for (const [k, ts] of downloadNotifiedMap) {
      if (now - ts >= DOWNLOAD_NOTIFY_WINDOW_MS) downloadNotifiedMap.delete(k);
    }
  }
  return true;
}

/**
 * 提取客户端真实 IP（项目部署在 Nginx 反代后）。
 * 优先取 X-Forwarded-For 首段（最接近客户端的代理 IP），避免反代后所有请求都显示为 127.0.0.1。
 */
function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  if (Array.isArray(forwarded) && forwarded.length) return forwarded[0];
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

/**
 * 浏览计数 + 24h 去重。
 * 计算 viewer_key（登录按 user_id，未登录按 IP），查询 photo_views：
 *  - 若窗口内已存在记录：跳过计数（返回 false）
 *  - 否则：UPDATE photos.views +1 并 INSERT OR REPLACE photo_views（返回 true）
 * 注：sqlite3 单连接默认串行化执行，SELECT→UPDATE→INSERT 序列调用之间不会被其他请求插入，等价于原子事务。
 * @param photoId 照片 ID
 * @param viewerKey 'user:<userId>' 或 'ip:<clientIp>'
 * @returns 是否计入了本次浏览（true=已计入，false=被去重）
 */
async function recordViewIfEligible(photoId: string, viewerKey: string): Promise<boolean> {
  const now = Date.now();
  const row = await db.get<{ last_viewed_at: number }>(
    'SELECT last_viewed_at FROM photo_views WHERE photo_id = ? AND viewer_key = ?',
    photoId,
    viewerKey
  );
  if (row && now - row.last_viewed_at < VIEW_DEDUP_WINDOW_MS) {
    return false; // 24h 内已浏览过，去重
  }
  await db.run('UPDATE photos SET views = views + 1 WHERE id = ?', photoId);
  await db.run(
    'INSERT OR REPLACE INTO photo_views (photo_id, viewer_key, last_viewed_at) VALUES (?, ?, ?)',
    photoId,
    viewerKey,
    now
  );
  return true;
}

/**
 * 判定请求是否来自已认证的管理员。
 * 通过 ADMIN_JWT_SECRET 校验 Bearer Token，有效则返回 true。
 * 用于图片代理路由放行管理员对未审核照片的访问。
 */
async function isAdminRequest(req: express.Request): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.substring(7);
  const admin = await verifyAdminToken(token);
  return admin !== null;
}

/**
 * 根据 OSS Key 在数据库中查找对应照片。
 * 遍历所有 URL 字段使用 LIKE 子串匹配，兼容已存储为完整预签名 URL 的历史数据。
 */
async function findPhotoByOssKey(key: string): Promise<any | null> {
  if (!key) return null;
  const pattern = `%${key}%`;
  return db.get(
    `SELECT * FROM photos WHERE 
      thumbnail_path LIKE ? OR 
      original_url LIKE ? OR 
      preview_url LIKE ? OR 
      watermarked_url LIKE ? 
    LIMIT 1`,
    [pattern, pattern, pattern, pattern]
  );
}

// multer 配置：内存存储 + 50MB 大小限制 + 仅允许常见图片格式
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('仅支持 JPG、PNG、WebP、HEIC 格式'));
    }
  },
});

/**
 * multer 上传错误处理中间件。
 * 统一将 MulterError 与文件类型错误转换为 400 JSON 响应。
 */
const handleUploadError = (err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({ success: false, message: '文件大小超过限制（最大50MB）' });
    } else {
      res.status(400).json({ success: false, message: '上传错误: ' + err.message });
    }
  } else if (err instanceof Error) {
    res.status(400).json({ success: false, message: err.message });
  } else {
    next(err);
  }
};

/**
 * 搜索已审核通过的照片。
 * 支持按关键词（标题/描述/注册号模糊匹配）、注册号、标签、热门标记过滤，并提供安全排序字段。
 * @query keyword 标题、描述或注册号关键词
 * @query registration 飞机注册号（归一化大写后模糊匹配，V3.2.0）
 * @query tag 标签名（JSON 子串匹配）
 * @query category 分区
 * @query is_hot 传 '1' 时仅返回用户勾选"热门意愿"的照片（V3.2.0）
 * @query sortBy 排序字段（白名单校验，防 SQL 注入）
 * @query sortOrder 排序方向 asc/desc
 */
router.get('/search', photoReadLimiter, async (req, res) => {
  try {
    const { keyword, registration, tag, tag_key, tag_value, category, is_hot, sortBy = 'created_at', sortOrder = 'desc' } = req.query;

    let query = 'SELECT id, title, thumbnail_path, tags, width, height, likes, views, registration_number, aircraft_type, airline, is_hot, category, created_at FROM photos WHERE status = "approved"';
    const params: any[] = [];
    const conditions: string[] = [];

    // 关键词匹配：转义 LIKE 特殊字符防止用户输入干扰 SQL 通配符；注册号同步纳入关键词检索
    // V4.6.0：机型/所属航司也纳入关键词检索（如搜「777」「国航」可直接命中）
    // 注意：SQLite 的 LIKE 默认没有转义字符，必须显式声明 ESCAPE '\'，
    // 否则 escapeLikePattern 产生的 `\%` 会被解释为「字面反斜杠 + 通配符」，
    // 导致含 % 或 _ 的关键词（如 100%、A_320）搜索结果恒为空。
    if (keyword) {
      const escapedKeyword = escapeLikePattern(String(keyword));
      conditions.push(
        "(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR UPPER(registration_number) LIKE ? ESCAPE '\\' OR aircraft_type LIKE ? ESCAPE '\\' OR airline LIKE ? ESCAPE '\\')"
      );
      params.push(
        `%${escapedKeyword}%`,
        `%${escapedKeyword}%`,
        `%${escapedKeyword.toUpperCase()}%`,
        `%${escapedKeyword}%`,
        `%${escapedKeyword}%`,
      );
    }

    // 注册号检索（V3.2.0）：归一化大写后模糊匹配，支持完整注册号或片段
    if (registration) {
      const normalized = String(registration).trim().toUpperCase();
      if (normalized) {
        conditions.push("UPPER(registration_number) LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLikePattern(normalized)}%`);
      }
    }

    // 热门意愿过滤（V3.2.0）
    if (is_hot === '1' || is_hot === 'true') {
      conditions.push('is_hot = 1');
    }

    // 标签匹配：tags 字段以 JSON 数组字符串存储，支持逗号分隔多个标签（AND 关系）。
    // V4.13.0：同时匹配 structured_tags 的字符串值（如 {"机型类型":"宽体机"}），
    // 保证首页按定稿标签分组（含存量结构化标签）与筛选页结果一致。
    if (tag) {
      const tagList = String(tag).split(',').map((t) => t.trim()).filter(Boolean);
      for (const tagName of tagList) {
        conditions.push("(tags LIKE ? ESCAPE '\\' OR structured_tags LIKE ? ESCAPE '\\')");
        const pattern = `%"${escapeLikePattern(tagName)}"%`;
        params.push(pattern, pattern);
      }
    }

    // 第三层细分标签（属性键值）过滤：structured_tags 以扁平 JSON 对象存储，
    // 采用 JSON 键值子串精确匹配（如 "机型类型":"宽体机"）
    if (tag_key && tag_value) {
      const attrKey = String(tag_key).trim();
      const attrValue = String(tag_value).trim();
      if (attrKey && attrValue) {
        conditions.push("structured_tags LIKE ? ESCAPE '\\'");
        params.push(`%"${escapeLikePattern(attrKey)}":"${escapeLikePattern(attrValue)}"%`);
      }
    }

    // 分区过滤：转义后精确匹配 category 字段，支持画廊按分区浏览
    if (category) {
      const escapedCategory = escapeLikePattern(String(category));
      conditions.push('category = ?');
      params.push(escapedCategory);
    }

    if (conditions.length > 0) {
      query += ' AND ' + conditions.join(' AND ');
    }

    // 排序字段白名单校验：避免用户传入非法字段名导致 SQL 注入
    const validSortBy = ['created_at', 'likes', 'views', 'title'];
    const validSortOrder = ['asc', 'desc'];
    const safeSortBy = validSortBy.includes(String(sortBy)) ? sortBy : 'created_at';
    const safeSortOrder = validSortOrder.includes(String(sortOrder)) ? sortOrder : 'desc';

    // V4.16.8 性能修复：新增可选分页。
    // 历史实现无 LIMIT，会把所有匹配的已审核照片一次性物化后返回 —— 画廊每次筛选
    // 都全量重传（5000 张约 1.2~2MB/次，是单页 24 条的约 200 倍），同时抬高 Node 内存。
    //
    // 兼容性：**不传 page 时保持原行为（返回全部）**，避免破坏现有前端调用方与
    // 第三方集成；传入 page 时才启用分页并额外返回 total。
    const rawPage = req.query.page;
    const paginated = rawPage !== undefined && rawPage !== '';
    const pageNum = Math.max(1, parseInt(String(rawPage), 10) || 1);
    const pageSizeNum = Math.min(48, Math.max(1, parseInt(String(req.query.page_size ?? req.query.pageSize ?? ''), 10) || 24));

    // V4.11（B3）：同秒并列时以 id 兜底，保证刷新/翻页顺序稳定
    query += ` ORDER BY ${safeSortBy} ${safeSortOrder}, id ${safeSortOrder}`;

    let total: number | null = null;
    if (paginated) {
      // 计数与取页共用同一组条件参数（不含 LIMIT/OFFSET）。
      // 直接复用条件片段拼接，避免对完整 SQL 做字符串切割（脆弱且易错）。
      const whereClause = conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : '';
      const countRow = await db.get<{ count: number }>(
        `SELECT COUNT(*) as count FROM photos WHERE status = "approved"${whereClause}`,
        params,
      );
      total = countRow?.count ?? 0;
      query += ' LIMIT ? OFFSET ?';
      params.push(pageSizeNum, (pageNum - 1) * pageSizeNum);
    }

    const photos = await db.all(query, params);

    // 解析 tags JSON 字符串为数组，并将缩略图地址转换为代理 URL
    const result = photos.map((photo: any) => {
      let tags: string[] = [];
      if (photo.tags) {
        try {
          tags = JSON.parse(photo.tags);
        } catch {
          // 旧数据兼容：tags 可能是空格分隔字符串
          tags = photo.tags.split(' ').filter(Boolean);
        }
      }
      const thumbnailUrl = getProxyUrl(photo.thumbnail_path, photo.id);
      return { ...photo, tags, thumbnail_path: thumbnailUrl };
    });

    // 分页模式额外返回 meta，便于前端做「加载更多」；非分页模式保持原响应结构
    if (paginated) {
      res.json({
        success: true,
        data: result,
        meta: {
          page: pageNum,
          page_size: pageSizeNum,
          total,
          has_more: (pageNum - 1) * pageSizeNum + result.length < (total ?? 0),
        },
      });
      return;
    }

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error searching photos:', error);
    res.status(500).json({ success: false, message: '搜索照片失败' });
  }
});

/**
 * 聚合查询所有已审核照片的标签集合。
 * 默认返回去重并按字典序排序的标签数组（string[]，向后兼容）。
 * @query with_counts 传 '1' 时返回 [{ name, count }]，按照片数降序，供"大标签"检索筛选展示（V3.2.0）
 */
/**
 * 标签聚合结果的进程内 TTL 缓存见 services/tagsCache.ts（V4.16.8）。
 * 原实现每次请求都全表拉取 tags 并在 Node 内聚合，且没有限速；
 * 现改为 60s TTL + 写路径主动失效。
 */

/**
 * 聚合查询所有已审核照片的标签集合。
 * 默认返回去重并按字典序排序的标签数组（string[]，向后兼容）。
 * @query with_counts 传 '1' 时返回 [{ name, count }]，按照片数降序，供"大标签"检索筛选展示（V3.2.0）
 */
router.get('/tags', photoReadLimiter, async (req, res) => {
  try {
    const withCounts = req.query.with_counts === '1' || req.query.with_counts === 'true';
    const cacheKey = withCounts ? 'counts' : 'plain';

    const cached = getTagsCache<unknown>(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.json({ success: true, data: cached });
    }

    const photos = await db.all('SELECT tags FROM photos WHERE status = "approved"');

    if (withCounts) {
      // 大标签聚合：统计每个标签关联的已审核照片数，降序返回
      const tagCounts = new Map<string, number>();
      photos.forEach((photo: any) => {
        parsePhotoTags(photo.tags).forEach((tag) => {
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        });
      });
      const tags = Array.from(tagCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      setTagsCache(cacheKey, tags);
      res.setHeader('X-Cache', 'MISS');
      return res.json({ success: true, data: tags });
    }

    const tagSet = new Set<string>();
    photos.forEach((photo: any) => {
      parsePhotoTags(photo.tags).forEach((tag) => tagSet.add(tag));
    });

    const tags = Array.from(tagSet).sort();
    setTagsCache(cacheKey, tags);
    res.setHeader('X-Cache', 'MISS');
    res.json({ success: true, data: tags });
  } catch (error) {
    console.error('Error fetching tags:', error);
    res.status(500).json({ success: false, message: '获取标签列表失败' });
  }
});

/**
 * 获取已审核通过的照片列表（按创建时间倒序）。
 * 支持分页参数 page（页码，从 1 开始）和 limit（每页条数，默认 50）。
 * 仅返回列表展示所需的最小字段集，并转换代理 URL。
 */
router.get('/', photoReadLimiter, async (req, res) => {
  try {
    // 解析分页参数：page 从 1 开始，limit 默认 50，上限 100 防止滥用
    const { pageSize: limit, offset } = parsePagination(req, {
      defaultSize: 50,
      maxSize: 100,
      sizeParam: 'limit',
    });

    // 解析分区过滤参数：存在时使用参数化查询精确匹配，避免 SQL 注入
    const { category, tag, tag_key, tag_value } = req.query;
    const params: any[] = [];
    let baseQuery = 'SELECT id, title, thumbnail_path, tags, structured_tags, width, height, category, created_at FROM photos WHERE status = "approved"';
    if (category) {
      baseQuery += ' AND category = ?';
      params.push(String(category));
    }
    // 第二层标签浏览：支持逗号分隔多标签（AND），按标签对象名精确匹配 JSON 数组元素
    // V4.13.0：同时匹配 structured_tags 字符串值，与首页定稿标签分组口径保持一致
    if (tag) {
      const tagList = String(tag).split(',').map((t) => t.trim()).filter(Boolean);
      for (const tagName of tagList) {
        baseQuery += " AND (tags LIKE ? ESCAPE '\\' OR structured_tags LIKE ? ESCAPE '\\')";
        const pattern = `%"${escapeLikePattern(tagName)}"%`;
        params.push(pattern, pattern);
      }
    }
    // 第三层标签浏览：按属性键值匹配结构化标签 JSON
    if (tag_key && tag_value) {
      const attrKey = String(tag_key).trim();
      const attrValue = String(tag_value).trim();
      if (attrKey && attrValue) {
        baseQuery += " AND structured_tags LIKE ? ESCAPE '\\'";
        params.push(`%"${escapeLikePattern(attrKey)}":"${escapeLikePattern(attrValue)}"%`);
      }
    }
    // V4.11（B3）：同秒并列时以 id 倒序兜底，保证作品集顺序稳定
    baseQuery += ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const photos = await db.all(baseQuery, params);

    const result = photos.map((photo: any) => {
      let tags: string[] = [];
      if (photo.tags) {
        try {
          tags = JSON.parse(photo.tags);
        } catch {
          tags = photo.tags.split(' ').filter(Boolean);
        }
      }
      const thumbnailUrl = getProxyUrl(photo.thumbnail_path, photo.id);
      return { ...photo, tags, thumbnail_path: thumbnailUrl };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching photos:', error);
    res.status(500).json({ success: false, message: '获取照片列表失败' });
  }
});

/**
 * 热门推荐列表（V4.1.2-beta.3）。
 * 仅返回管理端已确认热门（is_hot_confirmed=1）且已通过的照片，
 * 按「浏览量 + 点赞数×3」综合热度降序，供首页轮播与独立推荐页使用。
 * @query limit 返回数量（默认 12，上限 30）
 */
router.get('/hot', photoReadLimiter, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 12, 1), 30);
    const photos = await db.all(
      `SELECT id, title, thumbnail_path, tags, structured_tags, width, height, created_at, views, likes
       FROM photos
       WHERE status = 'approved' AND is_hot_confirmed = 1
       ORDER BY (views + likes * 3) DESC, created_at DESC
       LIMIT ?`,
      [limit]
    );

    const result = photos.map((photo: any) => {
      let tags: string[] = [];
      if (photo.tags) {
        try {
          tags = JSON.parse(photo.tags);
        } catch {
          tags = photo.tags.split(' ').filter(Boolean);
        }
      }
      return { ...photo, tags, thumbnail_path: getProxyUrl(photo.thumbnail_path, photo.id) };
    });

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching hot photos:', error);
    res.status(500).json({ success: false, message: '获取热门照片失败' });
  }
});

/**
 * 首页精品图列表（V4.16.0）。
 * 优先返回审核端显式设置的精品图（is_featured=1，按设置时间倒序）；
 * 若图库暂无精品图，则回退为综合热度最高（浏览量 + 点赞数×3）的已通过照片，
 * 保证首页展示位始终有内容。响应 meta.fallback 标识是否走了热度回退。
 * @query limit 返回数量（默认 6，上限 30）
 */
router.get('/featured', photoReadLimiter, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 6, 1), 30);
    const columns =
      'id, title, thumbnail_path, tags, structured_tags, width, height, category, created_at, views, likes, is_featured, featured_at';

    let photos = await db.all(
      `SELECT ${columns}
       FROM photos
       WHERE status = 'approved' AND is_featured = 1
       ORDER BY featured_at DESC, created_at DESC, id DESC
       LIMIT ?`,
      [limit]
    );
    let fallback = false;
    if (photos.length === 0) {
      fallback = true;
      photos = await db.all(
        `SELECT ${columns}
         FROM photos
         WHERE status = 'approved'
         ORDER BY (views + likes * 3) DESC, created_at DESC, id DESC
         LIMIT ?`,
        [limit]
      );
    }

    const result = photos.map((photo: any) => {
      let tags: string[] = [];
      if (photo.tags) {
        try {
          tags = JSON.parse(photo.tags);
        } catch {
          tags = photo.tags.split(' ').filter(Boolean);
        }
      }
      return { ...photo, tags, thumbnail_path: getProxyUrl(photo.thumbnail_path, photo.id) };
    });

    res.json({ success: true, data: result, meta: { fallback } });
  } catch (error) {
    console.error('Error fetching featured photos:', error);
    res.status(500).json({ success: false, message: '获取精品图失败' });
  }
});

/**
 * 获取照片详情。
 * 若携带有效 JWT，则可同时查看本人上传的未审核照片；
 * 否则仅返回已审核照片。访问后自动累加浏览量并附带上传者信息。
 * @param id 照片 ID
 */
router.get('/:id', photoReadLimiter, async (req, res) => {
  try {
    const { id } = req.params;

    // V1.7.0：可选鉴权用 loadAuthUser 统一加载，同时检查封禁/禁用状态与查看权限。
    // 匿名访客（无 token）放行公开浏览；登录用户受限（can_view=0）时返回 403。
    // 封禁/禁用用户的 token 不再有效（loadAuthUser 返回 error），降级为匿名访问公开已审核照片。
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr) {
      // token 有效但账号被封禁/禁用：返回明确提示，不降级为匿名（避免被封禁用户绕过）
      return res.status(authErr.status).json({ success: false, message: authErr.message, code: authErr.code });
    }
    const currentUserId = authUser ? authUser.id : null;
    if (authUser && !authUser.can_view) {
      return res.status(403).json({ success: false, message: '您已被禁止查看图片', code: 'PERMISSION_DENIED' });
    }

    // 已登录用户：可查看已审核或本人上传的照片；未登录：仅查看已审核照片
    let photo;
    if (currentUserId) {
      photo = await db.get('SELECT * FROM photos WHERE id = ? AND (status = "approved" OR user_id = ?)', id, currentUserId);
    } else {
      photo = await db.get('SELECT * FROM photos WHERE id = ? AND status = "approved"', id);
    }

    if (!photo) {
      return res.status(404).json({ success: false, message: '照片不存在' });
    }

    // 浏览计数：登录按 user_id 去重，未登录按 client IP 去重，24h 窗口内只计 1 次
    const viewerKey = currentUserId ? `user:${currentUserId}` : `ip:${getClientIp(req)}`;
    await recordViewIfEligible(id, viewerKey);

    // 查询上传者公开信息（仅返回 id、用户名、头像、称号）
    let uploader = null;
    if (photo.user_id) {
      const user = await db.get('SELECT id, username, avatar_url, user_title FROM users WHERE id = ?', photo.user_id);
      if (user) {
        uploader = {
          id: user.id,
          username: user.username || '用户',
          avatar_url: user.avatar_url,
          // V4.7.0：邀请码授予的称号（未授予为 null）
          title: user.user_title || null,
        };
      }
    }

    // 当前登录用户是否已点赞（未登录时为 false）
    let is_liked = false;
    if (currentUserId) {
      const likeRow = await db.get('SELECT 1 FROM photo_likes WHERE photo_id = ? AND user_id = ?', id, currentUserId);
      is_liked = !!likeRow;
    }

    // 重新查询最新浏览数（去重逻辑可能未自增）
    const freshPhoto = await db.get<{ views: number; likes: number }>(
      'SELECT views, likes FROM photos WHERE id = ?',
      id
    );

    // 驳回作品的审核员信息（V4.1.2-beta.3）：仅对已驳回作品展示审核员编号与审核时间，
    // 便于用户在申诉前核对；不暴露管理员内部 ID
    let reviewer = null;
    if (photo.status === 'rejected' && photo.reviewed_by) {
      const reviewerRow = await db.get<{ id: string; username: string }>(
        'SELECT id, username FROM admin_users WHERE id = ?',
        photo.reviewed_by
      );
      if (reviewerRow) {
        reviewer = { name: reviewerRow.username, reviewed_at: photo.reviewed_at || null };
      }
    }
    delete photo.reviewed_by;

    delete photo.altitude;
    // V4.10.0：经纬度为审核辅助信息，仅管理端详情返回，公开接口一律剔除
    delete photo.latitude;
    delete photo.longitude;
    res.json({
      success: true,
      data: {
        ...photo,
        // 用最新统计数覆盖 photo 对象上的旧值（去重逻辑可能未更新 views）
        views: freshPhoto?.views ?? photo.views,
        likes: freshPhoto?.likes ?? photo.likes,
        is_liked,
        // 所有图片地址统一转换为代理 URL，避免暴露 OSS 直链
        // 附带 photoId 参数以支持代理路由的快速鉴权
        original_url: getProxyUrl(photo.original_url, photo.id),
        thumbnail_path: getProxyUrl(photo.thumbnail_path, photo.id),
        preview_url: photo.preview_url ? getProxyUrl(photo.preview_url, photo.id) : '',
        watermarked_url: photo.watermarked_url ? getProxyUrl(photo.watermarked_url, photo.id) : '',
        // V4.13.0：异步处理派生图与状态（pending/processing 时前端回退原图并标注「处理中」）
        detail_url: photo.detail_key ? getProxyUrl(photo.detail_key, photo.id) : '',
        processing_status: photo.processing_status || 'done',
        // 统一走 parsePhotoTags：兼容旧版「空格分隔」格式，且脏数据不会抛异常导致整页 500
        tags: parsePhotoTags(photo.tags),
        uploader,
        // 审核驳回理由，仅在 rejected 状态下非空
        rejection_reason: photo.rejection_reason || null,
        // 审核员编号与审核时间，仅 rejected 状态非空
        reviewer,
      },
    });
  } catch (error) {
    console.error('Error fetching photo:', error);
    res.status(500).json({ success: false, message: '获取照片详情失败' });
  }
});

/**
 * 点赞照片（需登录）。
 * 强制从 JWT 解析 user_id（不再从 body 取，杜绝 anonymous 共用导致一个匿名点赞后所有人无法再赞）。
 * 重复点赞幂等返回当前计数。响应附带 is_liked 字段供前端切换 UI 状态。
 * @param id 照片 ID
 * @returns 最新点赞数 + is_liked 状态
 */
router.post('/:id/like', requireVerifiedEmail, async (req, res) => {
  try {
    const { id } = req.params;

    // 强制登录：未登录或令牌无效返回 401
    // V1.7.0：用 loadAuthUser 统一认证，查库检查封禁/禁用 + 点赞权限
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录后点赞',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }
    if (!authUser.can_like) {
      return res.status(403).json({ success: false, message: '您已被禁止点赞', code: 'PERMISSION_DENIED' });
    }
    const currentUserId = authUser.id;

    // V4.17.11 修复：幂等点赞改为「INSERT OR IGNORE + 以 changes 决定计数」并包进事务。
    //
    // 历史实现是「先 SELECT 是否已点赞 → 未点赞则 INSERT → UPDATE likes+1」：
    // 并发重复点赞时多个请求同时通过 SELECT 检查，随后全部执行 INSERT，
    // 除第一个外其余全部撞上 (photo_id,user_id) 唯一约束 → 500「点赞失败」；
    // 且 INSERT 与 UPDATE 之间若出错会出现「明细已写但计数未加」的不一致。
    // 现以 INSERT OR IGNORE 的 changes 作为唯一判据（原子、幂等），
    // 并让计数更新与明细写入处于同一事务。
    const { updatedPhoto, likedNow } = await withTransaction(async () => {
      const inserted = await db.run(
        'INSERT OR IGNORE INTO photo_likes (photo_id, user_id) VALUES (?, ?)',
        id,
        currentUserId
      );
      const insertedNow = (inserted.changes ?? 0) > 0;
      if (insertedNow) {
        await db.run('UPDATE photos SET likes = likes + 1 WHERE id = ?', id);
      }
      const photoRow = await db.get<{ likes: number; user_id: string | null; title: string }>(
        'SELECT likes, user_id, title FROM photos WHERE id = ?',
        id
      );
      return { updatedPhoto: photoRow ?? null, likedNow: insertedNow };
    });

    // V4.0.0：点赞通知——仅"新增点赞"（is_liked false→true）时通知所有者，
    // 取消点赞不产生通知；自赞（owner === 点赞人）不产生通知。
    // V4.17.11：以 likedNow（明细是否真正新增）为准，重复点赞不再重复发通知。
    if (likedNow && updatedPhoto?.user_id && updatedPhoto.user_id !== currentUserId) {
      await createNotification({
        user_id: updatedPhoto.user_id,
        type: 'photo_liked',
        title: '作品收到新点赞',
        content: `您的作品《${updatedPhoto.title}》收到了新的点赞`,
        related_type: 'photo',
        related_id: id,
      });
    }

    res.json({
      success: true,
      data: { likes: updatedPhoto?.likes || 0, is_liked: true },
    });
  } catch (error) {
    console.error('Error liking photo:', error);
    res.status(500).json({ success: false, message: '点赞失败' });
  }
});

/**
 * 取消点赞照片（需登录）。
 * 与点赞接口对称：未点赞时幂等返回当前值；已点赞则删除记录并扣减计数（MAX(0, ...) 防负数）。
 */
router.delete('/:id/like', requireVerifiedEmail, async (req, res) => {
  try {
    const { id } = req.params;

    // V1.7.0：用 loadAuthUser 统一认证 + 检查点赞权限（取消点赞同样受 can_like 约束）
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }
    if (!authUser.can_like) {
      return res.status(403).json({ success: false, message: '您已被禁止点赞', code: 'PERMISSION_DENIED' });
    }
    const currentUserId = authUser.id;

    // V4.17.11 修复：与点赞对称 —— 以 DELETE 的 changes 决定是否递减计数，
    // 并包进事务。原实现先 SELECT 再 DELETE + 无条件 -1，并发重复取消时
    // 第二个请求的 DELETE 命中 0 行却仍执行 likes-1，把别人的点赞数扣掉。
    const updatedPhoto = await withTransaction(async () => {
      const removed = await db.run(
        'DELETE FROM photo_likes WHERE photo_id = ? AND user_id = ?',
        id,
        currentUserId
      );
      if ((removed.changes ?? 0) > 0) {
        // MAX(0, likes - 1) 防止并发或异常情况下计数变为负数
        await db.run('UPDATE photos SET likes = MAX(0, likes - 1) WHERE id = ?', id);
      }
      return db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', id);
    });

    res.json({
      success: true,
      data: { likes: updatedPhoto?.likes || 0, is_liked: false },
    });
  } catch (error) {
    console.error('Error unliking photo:', error);
    res.status(500).json({ success: false, message: '取消点赞失败' });
  }
});

/**
 * 显式累加浏览量接口（24h 去重）。
 * 与详情接口共用 recordViewIfEligible helper，避免重复计数时调用方需要双次请求。
 * 响应附带 counted 字段标识本次浏览是否被计入。
 */
router.post('/:id/view', async (req, res) => {
  try {
    const { id } = req.params;

    // 登录按 user_id 去重，未登录按 client IP 去重
    const currentUserId = getOptionalUserId(req);
    const viewerKey = currentUserId ? `user:${currentUserId}` : `ip:${getClientIp(req)}`;
    const counted = await recordViewIfEligible(id, viewerKey);

    const updatedPhoto = await db.get<{ views: number }>('SELECT views FROM photos WHERE id = ?', id);

    res.json({
      success: true,
      data: { views: updatedPhoto?.views || 0, counted },
    });
  } catch (error) {
    console.error('Error incrementing view:', error);
    res.status(500).json({ success: false, message: '更新浏览量失败' });
  }
});

/**
 * OSS 图片代理接口。
 * 接收 OSS Key，生成预签名 URL 后通过服务端流式转发，避免前端直接持有 OSS 凭证。
 * 缩略图 404 时自动回退到原图；任何失败最终返回占位 SVG。
 * 安全策略：未审核照片（pending/rejected）的图片仅所有者可访问。
 * @param key OSS 对象 Key（URL 编码）
 */
router.get('/image/*', async (req: any, res) => {
  // 客户端提前断开连接时，通过 AbortController 取消上游 fetch，避免 response.body 残留占用
  const controller = new AbortController();
  req.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    // 通配符参数 [0] 携带完整的 OSS Key
    const key: string = req.params[0];
    let decodedKey = decodeURIComponent(key);

    // V4.16.8：图片代理是全站最高频接口，一页画廊就会触发几十次请求。
    // 原实现在此处无条件 console.log，导致 journald 写放大（单页 50 行日志）。
    // 改为仅在显式调试开关下输出，默认静默。
    if (process.env.IMAGE_PROXY_DEBUG === '1') {
      console.log('Proxy image request:', decodedKey);
    }

    // V1.7.0：功能权限检查（仅登录态生效）
    // - 匿名访客：普通访问放行（公开浏览）；download=1 需登录（401）
    // - 登录用户：封禁/禁用 → 401；can_view=0 普通访问 → 403；can_download=0 且 download=1 → 403
    const isDownload = req.query.download === '1';
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr) {
      return res.status(authErr.status).json({ success: false, message: authErr.message, code: authErr.code });
    }
    if (isDownload && !authUser) {
      // 下载需登录（匿名访客不可下载，用户确认的决策）
      return res.status(401).json({ success: false, message: '请先登录后下载', code: 'AUTH_REQUIRED' });
    }
    if (authUser) {
      if (isDownload && !authUser.can_download) {
        return res.status(403).json({ success: false, message: '您已被禁止下载图片', code: 'PERMISSION_DENIED' });
      }
      if (!isDownload && !authUser.can_view) {
        return res.status(403).json({ success: false, message: '您已被禁止查看图片', code: 'PERMISSION_DENIED' });
      }
      // V4.1.0：L2 处罚下载封禁执法点（匿名下载已在上方 401，此处仅登录用户下载时检查）
      if (isDownload) {
        const { banned } = await checkPenaltyCap(authUser.id, 'download');
        if (banned) {
          return res.status(403).json({
            success: false,
            code: 'DOWNLOAD_BANNED',
            message: '您的账号下载功能已被限制，如有疑问请联系管理员',
          });
        }
      }
    }

    // 安全检查：查找该图片所属的照片记录
    const photoId = req.query.photoId as string | undefined;
    let photo: any | null = null;

    if (photoId) {
      // 快速路径：通过 URL 参数传入 photoId，直接查询
      photo = await db.get('SELECT id, status, user_id FROM photos WHERE id = ?', photoId);
    }

    if (!photo) {
      // 兜底路径：通过 OSS Key 反查照片记录
      photo = await findPhotoByOssKey(decodedKey);
    }

    // 如果找到了照片且状态不是 approved，检查访问权限
    if (photo && photo.status && photo.status !== 'approved') {
      // 管理员可查看所有状态的照片，绕过审核状态限制
      const isAdmin = await isAdminRequest(req);
      if (!isAdmin) {
        const currentUserId = getOptionalUserId(req);
        // 非所有者尝试访问未审核照片 → 403 禁止
        if (!currentUserId || photo.user_id !== currentUserId) {
          console.log(`Blocked access to unapproved photo ${photo.id} (status: ${photo.status})`);
          return sendForbiddenImage(res);
        }
      }
    }

    const presignedUrl = await getFileUrl(decodedKey);

    const response = await fetch(presignedUrl, { signal: controller.signal });

    if (!response.ok) {
      // 缩略图不存在时尝试回退到原图：将 _thumb 后缀还原为原始扩展名
      if (response.status === 404 && decodedKey.includes('_thumb')) {
        const originalKey = decodedKey.replace('_thumb.webp', '.jpg').replace('_thumb.jpg', '.jpg').replace('_thumb.png', '.png');
        console.log('Thumbnail not found, falling back to original:', originalKey);

        const originalPresignedUrl = await getFileUrl(originalKey);
        const originalResponse = await fetch(originalPresignedUrl, { signal: controller.signal });

        if (!originalResponse.ok) {
          console.error('Original image also not found:', originalKey);
          return sendPlaceholderImage(res);
        }

        const contentType = originalResponse.headers.get('content-type') || 'image/jpeg';

        res.setHeader('Content-Type', contentType);
        if (originalResponse.body) {
          // 使用 pipe 自动处理背压和流清理，避免 reader 泄漏
          const { pipeline } = require('stream');
          const { Readable } = require('stream');
          const nodeStream = Readable.fromWeb(originalResponse.body);
          pipeline(nodeStream, res, (err: any) => {
            if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
              console.error('Stream pipeline error:', err);
            }
          });
        }
        return;
      }
      return sendPlaceholderImage(res);
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';

    res.setHeader('Content-Type', contentType);

    // V4.16.8 性能修复：图片代理此前完全没有 Cache-Control，浏览器每次导航/刷新
    // 都要重新请求 Node，Node 再回源 OSS（每张图 = presign + 一次 OSS GET + 流式转发）。
    // 首页/画廊一次加载几十张图，ECS 出口带宽与连接数成为瓶颈。
    //
    // 缓存策略按「内容是否可变」区分：
    // - 派生图（_thumb/_preview/_detail/_band 等，Key 由照片 ID + 版本后缀构成，内容不可变）
    //   → 长缓存 immutable，浏览器与 CDN 可长期复用。
    // - 原图 → 不设长缓存：审核状态/权限可能变化，且下载需登录，保持每次校验。
    // 占位图与错误分支不设缓存，避免把「临时失败」固化下来。
    if (!isDownload) {
      const isDerived =
        /_thumb\.|_preview\.|_detail\.|_band\./.test(decodedKey) || /\/thumb|preview|detail/.test(decodedKey);
      if (isDerived) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        // 原图：允许浏览器短暂缓存，但必须回源校验（审核/权限可能变化）
        res.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
      }
      // 透传上游 ETag，支持条件请求（304 时无需重新传输图片字节）
      const etag = response.headers.get('etag');
      if (etag) res.setHeader('ETag', etag);
    } else {
      // 下载走 Content-Disposition，不缓存，避免浏览器复用旧文件
      res.setHeader('Cache-Control', 'no-store');
    }

    // 支持下载模式：?download=1 时设置 Content-Disposition 触发浏览器保存到磁盘
    // 浏览器原生流式下载，无需前端 fetch blob 全量加载到内存，速度最快
    if (req.query.download === '1' && photo) {
      const titleRow = await db.get<{ title: string }>('SELECT title FROM photos WHERE id = ?', photo.id);
      const title = titleRow?.title || photo.id;
      // RFC 5987：ASCII 兜底 filename + UTF-8 编码 filename*，支持中文文件名
      const safeName = encodeURIComponent(`${title}.jpg`).replace(/['%]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${photo.id}.jpg"; filename*=UTF-8''${safeName}`);

      // V4.0.0：下载通知——所有者存在且非下载人本人时通知；同一 (photo, viewer) 24h 内仅发一次
      if (authUser && photo.user_id && photo.user_id !== authUser.id && shouldNotifyDownload(photo.id, authUser.id)) {
        await createNotification({
          user_id: photo.user_id,
          type: 'photo_downloaded',
          title: '作品被下载',
          content: `您的作品《${title}》被 ${authUser.username || '其他用户'} 下载了`,
          related_type: 'photo',
          related_id: photo.id,
        });
      }
    }

    if (response.body) {
      // 使用 pipeline 自动处理背压和流清理，避免 reader 泄漏
      const { pipeline } = require('stream');
      const { Readable } = require('stream');
      const nodeStream = Readable.fromWeb(response.body);
      pipeline(nodeStream, res, (err: any) => {
        if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          console.error('Stream pipeline error:', err);
        }
      });
    }
  } catch (error: any) {
    // 客户端主动断开导致的 abort 不视为错误
    if (error?.name === 'AbortError') {
      console.log('Proxy image request aborted by client:', req.params[0]);
      return;
    }
    console.error('Error proxying image:', error);
    sendPlaceholderImage(res);
  }
});

/**
 * 返回占位 SVG 图片。
 * 当 OSS 图片不可用时作为兜底响应，保证前端能正常渲染图片位。
 */
function sendPlaceholderImage(res: any) {
  const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
    <rect width="400" height="300" fill="#374151" />
    <text x="200" y="140" text-anchor="middle" fill="#9CA3AF" font-family="sans-serif" font-size="16">图片暂不可用</text>
    <text x="200" y="165" text-anchor="middle" fill="#6B7280" font-family="sans-serif" font-size="12">Image Unavailable</text>
  </svg>`;
  
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Content-Length', Buffer.byteLength(svgContent));
  res.send(svgContent);
}

/**
 * 返回禁止访问的占位 SVG 图片。
 * 当非所有者尝试访问未审核照片时返回，明确告知无权查看。
 */
function sendForbiddenImage(res: any) {
  const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
    <rect width="400" height="300" fill="#991B1B" />
    <text x="200" y="130" text-anchor="middle" fill="#FCA5A5" font-family="sans-serif" font-size="16">访问被禁止</text>
    <text x="200" y="155" text-anchor="middle" fill="#F87171" font-family="sans-serif" font-size="12">照片正在审核中</text>
    <text x="200" y="175" text-anchor="middle" fill="#EF4444" font-family="sans-serif" font-size="10">Access Denied</text>
  </svg>`;
  
  res.status(403);
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Content-Length', Buffer.byteLength(svgContent));
  res.send(svgContent);
}

/**
 * 生成 OSS 预签名上传地址（需登录）。
 * 前端使用该地址直接 PUT 上传文件至 OSS，无需经过服务端中转。
 * @body fileName 目标文件名
 * @returns uploadUrl 预签名上传 URL、key OSS 对象 Key
 */
router.post('/upload/presigned', uploadMetaLimiter, requireVerifiedEmail, async (req, res) => {
  try {
    // V1.7.0：用 loadAuthUser 统一认证，查库检查封禁/禁用状态 + can_upload 权限
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录后上传',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }
    if (!authUser.can_upload) {
      return res.status(403).json({ success: false, message: '您已被禁止上传图片', code: 'PERMISSION_DENIED' });
    }

    // V4.0.0：一级处罚上传禁令校验（认证后、业务处理前拦截）
    const uploadBanned = await checkUploadBan(authUser.id);
    if (uploadBanned) {
      return res.status(uploadBanned.status).json(uploadBanned.payload);
    }

    // V1.8.0：上传为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', authUser.id, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    const { fileName } = req.body;

    if (!fileName) {
      return res.status(400).json({ success: false, message: '文件名不能为空' });
    }

    const presignedUrl = await generatePresignedUploadUrl(fileName);

    // V4.13.0：登记预签名凭证，完成回调时校验 Key 归属与一次性消费，
    // 防止客户端拿他人 OSS Key 冒充上传完成
    const now = new Date();
    await db.run(
      `INSERT INTO photo_upload_intents (oss_key, user_id, created_at, expires_at)
       VALUES (?, ?, ?, ?)`,
      [
        presignedUrl.key,
        authUser.id,
        now.toISOString(),
        new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      ],
    );

    res.json({
      success: true,
      data: {
        uploadUrl: presignedUrl.url,
        key: presignedUrl.key,
      },
    });
  } catch (error) {
    console.error('Error generating presigned URL:', error);
    res.status(500).json({ success: false, message: '生成上传地址失败' });
  }
});

/**
 * 预签名上传完成回调接口（需登录）。
 * 前端直传 OSS 成功后调用，服务端确认上传结果并写入照片元数据。
 * 照片 ID 取当前最大数值 ID + 1，并补零至 6 位。
 */
router.post('/upload/complete', uploadMetaLimiter, requireVerifiedEmail, async (req, res) => {
  // V4.9.0：上传成功率/延迟埋点
  const metricStart = Date.now();
  res.once('finish', () => recordOutcome('upload', res.statusCode, Date.now() - metricStart));
  try {
    // V1.7.0：用 loadAuthUser 统一认证，查库检查封禁/禁用状态 + can_upload 权限
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录后上传',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }
    if (!authUser.can_upload) {
      return res.status(403).json({ success: false, message: '您已被禁止上传图片', code: 'PERMISSION_DENIED' });
    }

    // V4.0.0：一级处罚上传禁令校验（认证后、业务处理前拦截）
    const uploadBanned = await checkUploadBan(authUser.id);
    if (uploadBanned) {
      return res.status(uploadBanned.status).json(uploadBanned.payload);
    }
    const userId = authUser.id;

    // V1.8.0：上传完成落库为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', authUser.id, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    const {
      key,
      title,
      tags,
      description,
      camera_model,
      vehicle,
      location,
      altitude,
      focal_length,
      iso,
      shutter_speed,
      aperture,
      width,
      height,
      registration_number,
      is_hot,
      category,
      structured_tags,
      watermarkText,
      watermarkX,
      watermarkY,
      watermarkOpacity,
      watermarkSize,
    } = req.body;

    if (!key) {
      return res.status(400).json({ success: false, message: '文件Key不能为空' });
    }

    // V4.1.2-beta.2：飞机注册号仅「航空」分区必填；其他分区选填（合法则归一化落库，空或非法置空）。
    // 未传 category（旧客户端）时按非航空处理，避免与前端分区分级校验规则不一致。
    const isAviationCategory = String(category ?? '').trim().toLowerCase() === 'aviation';
    const normalizedRegistration = normalizeRegistrationNumber(registration_number);
    if (isAviationCategory && !normalizedRegistration) {
      return res.status(400).json({
        success: false,
        code: 'REGISTRATION_REQUIRED',
        message: '请填写有效的飞机注册号（2-20 位字母/数字/连字符，如 B-1234）',
      });
    }

    // V4.6.0：航空分区按注册号自动识别机型/所属航司，失败降级为空
    const aircraftInfoPromise = isAviationCategory && normalizedRegistration && normalizedRegistration !== 'N/A'
      ? lookupAircraft(normalizedRegistration).catch(() => null)
      : Promise.resolve(null);

    // 第二层标签必填（V4.1.2-beta.3）：tags 须至少包含一个标签对象名，保证作品可被二层下钻检索
    const parsedTagList = tags
      ? (Array.isArray(tags) ? tags : String(tags).split(/[,，]/).map((t: string) => t.trim())).filter(Boolean)
      : [];
    if (parsedTagList.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'TAG_OBJECT_REQUIRED',
        message: '请至少选择一个第二层标签',
      });
    }

    // 结构化标签 JSON：解析后逐字段过滤敏感值，解析失败兜底为空对象
    let validatedStructuredTags = '{}';
    if (structured_tags) {
      try {
        const parsedTags = typeof structured_tags === 'string' ? JSON.parse(structured_tags) : structured_tags;
        const filteredTags: Record<string, any> = {};
        const bl = ['军用', '部队', '歼', '运-8', '运-9', '直-10', '直-20', '坦克', '装甲', '导弹', '雷达站', '军港', '护卫舰', '驱逐舰'];
        for (const [k, value] of Object.entries(parsedTags)) {
          if (!bl.some((w) => String(value).includes(w))) {
            filteredTags[k] = value;
          }
        }
        validatedStructuredTags = JSON.stringify(filteredTags);
      } catch {
        validatedStructuredTags = '{}';
      }
    }

    // V4.13.0：校验预签名凭证——Key 必须由本人申请、未消费且未过期，防止冒用他人对象
    const intent = await db.get<{ user_id: string; expires_at: string; consumed_at: string | null }>(
      'SELECT user_id, expires_at, consumed_at FROM photo_upload_intents WHERE oss_key = ?',
      [key],
    );
    if (!intent || intent.user_id !== userId) {
      return res.status(403).json({
        success: false,
        code: 'UPLOAD_KEY_NOT_OWNED',
        message: '上传凭证无效，请重新发起上传',
      });
    }
    if (intent.consumed_at) {
      return res.status(409).json({
        success: false,
        code: 'UPLOAD_KEY_CONSUMED',
        message: '该上传凭证已被使用，请重新发起上传',
      });
    }
    if (Date.parse(intent.expires_at) < Date.now()) {
      return res.status(410).json({
        success: false,
        code: 'UPLOAD_SESSION_EXPIRED',
        message: '上传凭证已过期，请重新发起上传',
      });
    }

    // 确认 OSS 对象确实存在并取得原图体积（异步处理按体积选择详情图缩放比例）
    const objectInfo = await objectExists(key);
    if (!objectInfo.exists) {
      return res.status(400).json({
        success: false,
        code: 'UPLOAD_OBJECT_NOT_FOUND',
        message: '未找到已上传的原图，请重新上传',
      });
    }
    // V4.13.0：原图体积上限 50MB（与直传接口一致），防止超大对象拖垮 Worker 内存
    const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
    if (objectInfo.size <= 0) {
      return res.status(400).json({
        success: false,
        code: 'UPLOAD_OBJECT_EMPTY',
        message: '上传的原图为空，请重新上传',
      });
    }
    if (objectInfo.size > MAX_UPLOAD_BYTES) {
      // 超限对象直接清理，避免占用 OSS 存储
      try {
        await deleteFromOSS(key);
      } catch (error) {
        console.warn('[Upload] 清理超限原图失败:', error);
      }
      return res.status(413).json({
        success: false,
        code: 'UPLOAD_TOO_LARGE',
        message: '原图超过 50MB 上限，请压缩后再上传',
      });
    }

    // 水印配置：与直传路径同构，Worker 生成详情派生图时按此叠加文字水印与底部信息条
    let watermarkConfig: WatermarkConfig | undefined;
    if (watermarkText) {
      watermarkConfig = {
        text: watermarkText,
        x: parseInt(watermarkX) || 0,
        y: parseInt(watermarkY) || 0,
        opacity: parseFloat(watermarkOpacity) || 0.6,
        size: parseInt(watermarkSize) || 32,
        band: {
          siteName: 'TLRphotos',
          ownerName: authUser.username || 'TLRphotos 用户',
          year: new Date().getFullYear(),
        },
      };
    }

    // 等待航空器识别结果（与 OSS 校验并行发起）
    const aircraftInfo = await aircraftInfoPromise;

    // V4.6.2：将识别出的机型/航司写入结构化标签「机型」「航司」字段（仅当用户未手动填写时）
    const structuredTagsWithAircraft = mergeAircraftInfoIntoTags(validatedStructuredTags, aircraftInfo);

    // tags 字段支持数组或中英文逗号分隔字符串，统一序列化为 JSON 数组字符串存储
    const newPhoto = {
      title: title || '未命名照片',
      // 异步处理完成前缩略图回退原图，保证属主/审核端可查看；Worker 完成后替换为 800px 缩略图
      thumbnail_path: key,
      original_url: key,
      user_id: userId, // V1.5.0：补 user_id 字段，防止落库为 NULL
      category: category || null,
      tags: JSON.stringify(parsedTagList),
      structured_tags: structuredTagsWithAircraft,
      width: width || 0,
      height: height || 0,
      description: description || '',
      camera_model: camera_model || '',
      vehicle: vehicle || '',
      location: location || '',
      altitude: altitude || 0,
      focal_length: focal_length || '',
      iso: iso || 0,
      shutter_speed: shutter_speed || '',
      aperture: aperture || '',
      registration_number: normalizedRegistration,
      aircraft_type: aircraftInfo?.aircraftType || '',
      airline: aircraftInfo?.airline || '',
      is_hot: normalizeIsHot(is_hot),
      watermark_config: watermarkConfig ? JSON.stringify(watermarkConfig) : '{}',
      original_bytes: objectInfo.size,
      processing_status: 'pending',
      likes: 0,
      views: 0,
      created_at: new Date().toISOString(),
    };

    // V4.17.4：改用 withTransaction 串行化（原手写 BEGIN IMMEDIATE 跨 await，
    // 与其它请求交错时可能被对方的 ROLLBACK 波及，导致照片未入库但凭证已消费）。
    // 同时把 ID 生成从「ORDER BY CAST(id AS INTEGER) DESC LIMIT 1」（全表扫描 + 排序）
    // 改为 MAX(id)（走主键索引，O(log n)）—— 原写法在写锁持有期间执行，
    // 照片越多越慢，会阻塞其它写请求。
    let newId = '';
    await withTransaction(async () => {
      const maxIdResult = await db.get('SELECT MAX(id) AS id FROM photos');
      let currentMaxId = 0;
      if (maxIdResult?.id) {
        const parsed = parseInt(String(maxIdResult.id), 10);
        if (!isNaN(parsed) && parsed > 0) {
          currentMaxId = parsed;
        }
      }
      newId = String(currentMaxId + 1).padStart(6, '0');

      await db.run(
        `INSERT INTO photos
          (id, title, thumbnail_path, original_url, user_id, category, tags, structured_tags,
           width, height, description, camera_model, vehicle, location, altitude,
           focal_length, iso, shutter_speed, aperture, registration_number, aircraft_type, airline,
           is_hot, watermark_config, original_bytes, processing_status, likes, views, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        newId,
        newPhoto.title,
        newPhoto.thumbnail_path,
        newPhoto.original_url,
        newPhoto.user_id,
        newPhoto.category,
        newPhoto.tags,
        newPhoto.structured_tags,
        newPhoto.width,
        newPhoto.height,
        newPhoto.description,
        newPhoto.camera_model,
        newPhoto.vehicle,
        newPhoto.location,
        newPhoto.altitude,
        newPhoto.focal_length,
        newPhoto.iso,
        newPhoto.shutter_speed,
        newPhoto.aperture,
        newPhoto.registration_number,
        newPhoto.aircraft_type,
        newPhoto.airline,
        newPhoto.is_hot,
        newPhoto.watermark_config,
        newPhoto.original_bytes,
        newPhoto.processing_status,
        newPhoto.likes,
        newPhoto.views,
        newPhoto.created_at
      );

      // 凭证一次性消费，重复调用直接 409（上方已校验）
      await db.run('UPDATE photo_upload_intents SET consumed_at = ? WHERE oss_key = ?', [
        new Date().toISOString(),
        key,
      ]);

    });

    // V4.13.0：登记异步水印/压缩任务；PHOTO_ASYNC_PROCESSING=off 时内联处理（排障降级）
    const taskId = await createPhotoTask(db, newId, key, objectInfo.size);
    const asyncProcessing = isAsyncProcessingEnabled();
    if (!asyncProcessing) {
      await processPhotoTaskNow(db, taskId);
    }

    res.json({
      success: true,
      data: {
        photoId: newId,
        key,
        processing: asyncProcessing,
        // 返回代理 URL 而非 OSS 直链；处理完成前指向原图
        url: `/api/photos/image/${encodeURIComponent(key)}?photoId=${newId}`,
        thumbnailUrl: `/api/photos/image/${encodeURIComponent(key)}?photoId=${newId}`,
      },
    });
  } catch (error) {
    console.error('Error completing upload:', error);
    res.status(500).json({ success: false, message: '上传完成处理失败' });
  }
});

/**
 * 直接上传图片接口（服务端中转）。
 * 接收 multipart 文件流，依次完成：JWT 鉴权 → 敏感词校验 → 图片处理（缩略图/预览图/水印图）
 * → OSS 上传 → 元数据写入。新照片状态固定为 pending，需管理员审核后才能在前台展示。
 * 所有大 Buffer（multer 原始上传 Buffer、sharp 生成 Buffer）统一接入 MemoryManager，
 * 在 finally 中显式释放，避免 OOM。
 * @multipart image 图片文件
 */
router.post(
  '/upload',
  // V4.9.0：按文件体积设置超时 → IP 限流 → 并发闸门，全部在 multer 解析大文件前拦截
  uploadTimeout,
  uploadMetaLimiter,
  uploadGate,
  // V1.10.1：认证与上传权限必须在 multer 解析前完成，
  // 未认证请求直接 401，不再先进入文件解析/缓冲层
  requireAuth,
  // V2.0.0：邮箱未确权账户同样在文件解析前拒绝
  requireVerifiedEmail,
  async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.authUser?.can_upload) {
      res.status(403).json({ success: false, message: '您已被禁止上传图片', code: 'PERMISSION_DENIED' });
      return;
    }
    // V4.0.0：一级处罚上传禁令在文件解析前拦截，被处罚请求不进入 multer 缓冲
    const uploadBanned = await checkUploadBan(req.authUser.id);
    if (uploadBanned) {
      res.status(uploadBanned.status).json(uploadBanned.payload);
      return;
    }
    next();
  },
  // V4.9.0：登录用户上传频次限制（按 userId 计数），抑制单账号批量刷图
  uploadUserLimiter,
  upload.single('image'),
  handleUploadError,
  async (req: express.Request, res: express.Response) => {
  // V4.9.0：上传成功率/延迟埋点
  const metricStart = Date.now();
  res.once('finish', () => recordOutcome('upload', res.statusCode, Date.now() - metricStart));
  let processedImages: Awaited<ReturnType<typeof processImage>> | null = null;
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: '请选择要上传的图片' });
    }

    // 1) 登记 multer 原始 Buffer，便于 Manager 异常时兜底回收
    memoryManager.registerBuffer(
      `upload:${file.fieldname}:${Date.now()}`,
      file.buffer.byteLength,
      () => {
        // Buffer.fill(0) 显式清零，立即释放给操作系统（Node.js 版本支持的情况下）
        try {
          (file.buffer as any).fill?.(0);
        } catch {
          /* ignore */
        }
        // 把 req.file 置空，让 GC 在下一轮能够回收这段内存
        (req as any).file = null;
        return true;
      }
    );

    // 强制登录：与 V1.4.0 点赞强制登录策略一致，杜绝匿名上传
    // V1.7.0：用 loadAuthUser 统一认证，查库检查封禁/禁用状态 + 功能权限
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录后上传',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }
    if (!authUser.can_upload) {
      return res.status(403).json({ success: false, message: '您已被禁止上传图片', code: 'PERMISSION_DENIED' });
    }

    // V4.0.0：一级处罚上传禁令校验（认证后、业务处理前拦截）
    const uploadBanned = await checkUploadBan(authUser.id);
    if (uploadBanned) {
      return res.status(uploadBanned.status).json(uploadBanned.payload);
    }
    const userId = authUser.id;

    // V1.8.0：直传为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', authUser.id, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    const {
      title,
      tags,
      description,
      camera_model,
      vehicle,
      location,
      altitude,
      focal_length,
      iso,
      shutter_speed,
      aperture,
      width,
      height,
      watermarkText,
      watermarkX,
      watermarkY,
      watermarkOpacity,
      watermarkSize,
      category,
      structured_tags,
      registration_number,
      is_hot,
    } = req.body;

    // 分区必填校验：未提供 category 时早期返回，避免后续无意义的图片处理与 OSS 上传
    if (!category) {
      return res.status(400).json({ success: false, message: '请选择照片分区' });
    }

    // V4.1.2-beta.2：飞机注册号仅「航空」分区必填；其他分区选填（合法则归一化落库，空或非法置空）
    const isAviationCategory = String(category).trim().toLowerCase() === 'aviation';
    const normalizedRegistration = normalizeRegistrationNumber(registration_number);
    if (isAviationCategory && !normalizedRegistration) {
      return res.status(400).json({
        success: false,
        code: 'REGISTRATION_REQUIRED',
        message: '请填写有效的飞机注册号（2-20 位字母/数字/连字符，如 B-1234）',
      });
    }

    // V4.6.0：航空分区按注册号自动识别机型/所属航司。
    // 与图片处理并行发起，命中即落库；超时/未收录/上游异常一律降级为 null，绝不阻断上传。
    const aircraftInfoPromise = isAviationCategory && normalizedRegistration && normalizedRegistration !== 'N/A'
      ? lookupAircraft(normalizedRegistration).catch(() => null)
      : Promise.resolve(null);

    // 水印配置：仅当提供水印文本时构造配置对象，否则留空
    // band：底部信息条（网站名 + 著作权=上传者用户名），与文字水印同一次渲染写入成品图
    let watermarkConfig: WatermarkConfig | undefined;
    if (watermarkText) {
      watermarkConfig = {
        text: watermarkText,
        x: parseInt(watermarkX) || 0,
        y: parseInt(watermarkY) || 0,
        opacity: parseFloat(watermarkOpacity) || 0.6,
        size: parseInt(watermarkSize) || 32,
        band: {
          siteName: 'TLRphotos',
          ownerName: authUser.username || 'TLRphotos 用户',
          year: new Date().getFullYear(),
        },
      };
    }

    // 军事相关敏感词黑名单：标题、描述、标签、结构化标签均需校验
    const blacklist = ['军用', '部队', '歼', '运-8', '运-9', '直-10', '直-20', '坦克', '装甲', '导弹', '雷达站', '军港', '护卫舰', '驱逐舰'];
    const checkBlacklist = (text: string) => {
      if (!text) return false;
      return blacklist.some(word => text.includes(word));
    };

    if (checkBlacklist(title) || checkBlacklist(description) || checkBlacklist(tags)) {
      return res.status(400).json({ success: false, message: '内容包含敏感词汇，无法上传' });
    }

    // 第二层标签必填（V4.1.2-beta.3）：至少选择一个标签对象，保证作品可被二层下钻检索
    const parsedTagList = tags
      ? (Array.isArray(tags) ? tags : String(tags).split(/[,，]/).map((t: string) => t.trim())).filter(Boolean)
      : [];
    if (parsedTagList.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'TAG_OBJECT_REQUIRED',
        message: '请至少选择一个第二层标签',
      });
    }

    // 结构化标签 JSON：解析后逐字段过滤敏感值，解析失败兜底为空对象
    let validatedStructuredTags = '{}';
    if (structured_tags) {
      try {
        const parsedTags = typeof structured_tags === 'string' ? JSON.parse(structured_tags) : structured_tags;
        const filteredTags: Record<string, any> = {};
        for (const [key, value] of Object.entries(parsedTags)) {
          if (!checkBlacklist(String(value))) {
            filteredTags[key] = value;
          }
        }
        validatedStructuredTags = JSON.stringify(filteredTags);
      } catch {
        validatedStructuredTags = '{}';
      }
    }

    // 生成缩略图、预览图、水印图（如有配置）
    processedImages = await processImage(file.buffer, file.originalname, watermarkConfig);

    // 批量上传至 OSS，返回各尺寸图片的访问 URL
    const uploadedUrls = await uploadProcessedImages(processedImages);

    // 生成自增 6 位补零 ID
    const maxIdResult = await db.get("SELECT id FROM photos ORDER BY CAST(id AS INTEGER) DESC LIMIT 1");
    let currentMaxId = 0;
    if (maxIdResult?.id) {
      const parsed = parseInt(maxIdResult.id, 10);
      if (!isNaN(parsed) && parsed > 0) {
        currentMaxId = parsed;
      }
    }
    const newId = String(currentMaxId + 1).padStart(6, '0');

    // 等待航空器识别结果（此前已与图片处理并行发起，此处通常已完成，不额外增加等待）
    const aircraftInfo = await aircraftInfoPromise;

    // V4.6.2：将识别出的机型/航司写入结构化标签「机型」「航司」字段（仅当用户未手动填写时）
    const structuredTagsWithAircraft = mergeAircraftInfoIntoTags(validatedStructuredTags, aircraftInfo);

    const newPhoto = {
      id: newId,
      title: title || '未命名照片',
      thumbnail_path: uploadedUrls.thumbnailUrl,
      original_url: uploadedUrls.previewUrl,
      preview_url: uploadedUrls.previewUrl,
      watermarked_url: uploadedUrls.watermarkedUrl || '',
      watermark_config: watermarkConfig ? JSON.stringify(watermarkConfig) : '{}',
      user_id: userId || null,
      category: category || null,
      tags: JSON.stringify(parsedTagList),
      structured_tags: structuredTagsWithAircraft,
      width: width || 0,
      height: height || 0,
      description: description || '',
      camera_model: camera_model || '',
      vehicle: vehicle || '',
      location: location || '',
      altitude: altitude || 0,
      focal_length: focal_length || '',
      iso: iso || 0,
      shutter_speed: shutter_speed || '',
      aperture: aperture || '',
      registration_number: normalizedRegistration,
      aircraft_type: aircraftInfo?.aircraftType || '',
      airline: aircraftInfo?.airline || '',
      is_hot: normalizeIsHot(is_hot),
      likes: 0,
      views: 0,
      created_at: new Date().toISOString(),
    };

    // 写入照片记录，状态固定为 pending 等待管理员审核
    await db.run(
      `INSERT INTO photos
        (id, title, thumbnail_path, original_url, preview_url, watermarked_url, watermark_config, user_id,
         category, tags, structured_tags, width, height, description, camera_model, vehicle, location, altitude,
         focal_length, iso, shutter_speed, aperture, registration_number, aircraft_type, airline, is_hot, likes, views, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newPhoto.id,
      newPhoto.title,
      newPhoto.thumbnail_path,
      newPhoto.original_url,
      newPhoto.preview_url,
      newPhoto.watermarked_url,
      newPhoto.watermark_config,
      newPhoto.user_id,
      newPhoto.category,
      newPhoto.tags,
      newPhoto.structured_tags,
      newPhoto.width,
      newPhoto.height,
      newPhoto.description,
      newPhoto.camera_model,
      newPhoto.vehicle,
      newPhoto.location,
      newPhoto.altitude,
      newPhoto.focal_length,
      newPhoto.iso,
      newPhoto.shutter_speed,
      newPhoto.aperture,
      newPhoto.registration_number,
      newPhoto.aircraft_type,
      newPhoto.airline,
      newPhoto.is_hot,
      newPhoto.likes,
      newPhoto.views,
      'pending',
      newPhoto.created_at
    );

    res.json({
      success: true,
      data: {
        photoId: newId,
        // 返回代理 URL，前端可直接通过该地址访问图片
        thumbnailUrl: `/api/photos/image/${encodeURIComponent(processedImages.thumbnailKey)}`,
        previewUrl: `/api/photos/image/${encodeURIComponent(processedImages.previewKey)}`,
        ...(processedImages.watermarkedKey
          ? { watermarkedUrl: `/api/photos/image/${encodeURIComponent(processedImages.watermarkedKey)}` }
          : {}),
      },
    });
  } catch (error) {
    console.error('Error processing upload:', error);
    res.status(500).json({ success: false, message: '图片处理失败: ' + (error instanceof Error ? error.message : '未知错误') });
  } finally {
    // 不管成功失败，显式释放 sharp 衍生 Buffer 和 multer 原始 Buffer，避免 V8 新生代晋升到老年代
    if (processedImages) {
      disposeProcessedBuffers(processedImages);
    }
    if (req.file) {
      try {
        (req.file.buffer as any).fill?.(0);
      } catch {
        /* ignore */
      }
      (req as any).file = null;
    }
  }
});

/**
 * 删除照片。
 * 校验 JWT 与照片归属权后，先删除 OSS 上的原图、缩略图、预览图、水印图，
 * 再删除数据库点赞记录与照片记录，保证资源与数据一致。
 * @param id 照片 ID
 */
router.delete('/:id', requireVerifiedEmail, async (req, res) => {
  try {
    const { id } = req.params;

    // 强制鉴权：必须携带有效 Bearer Token
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: '未授权' });
    }

    const token = authHeader.substring(7);
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    } catch {
      return res.status(401).json({ success: false, message: '无效的令牌' });
    }

    const photo = await db.get('SELECT * FROM photos WHERE id = ?', id);
    if (!photo) {
      return res.status(404).json({ success: false, message: '照片不存在' });
    }

    // 权限校验：仅上传者本人可删除
    if (photo.user_id !== decoded.userId) {
      return res.status(403).json({ success: false, message: '无权删除此照片' });
    }

    // V1.8.0：删除照片为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', decoded.userId, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    // 从完整 OSS URL 或纯 Key 中提取对象 Key（去除域名前缀与查询参数）
    const extractKey = (url: string) => {
      if (!url) return null;
      const ossDomain = 'https://tlr-main.oss-cn-hongkong.aliyuncs.com/';
      if (url.startsWith(ossDomain)) {
        return url.replace(ossDomain, '').split('?')[0];
      }
      // V4.13.0：异步上传落库为纯 Key，直接返回（外部 URL 不处理）
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return url.split('?')[0];
      }
      return null;
    };

    // 收集所有需要清理的 OSS 对象 Key
    const keysToDelete = [
      extractKey(photo.original_url),
      extractKey(photo.thumbnail_path),
      extractKey(photo.preview_url),
      extractKey(photo.watermarked_url),
      extractKey(photo.detail_key),
    ].filter(Boolean);

    // V4.17.12：改为单事务删除 + 事务提交后再删 OSS 对象。
    // 原实现三个 DELETE 无事务（中途失败会留下孤儿数据），且先删 OSS 后删库 ——
    // 库操作失败时照片还在但图片已丢，页面直接破图。
    // 先删点赞记录再删照片，避免外键级联问题（虽已配置 ON DELETE CASCADE，显式删除更安全）
    await withTransaction(async () => {
      await db.run('DELETE FROM photo_likes WHERE photo_id = ?', id);
      // V4.13.0：清理异步处理任务，避免 Worker 继续处理已删除照片
      await db.run('DELETE FROM photo_tasks WHERE photo_id = ?', id);
      await db.run('DELETE FROM photos WHERE id = ?', id);
    });

    // 事务提交后逐个删除 OSS 对象，单文件失败不影响整体流程
    for (const key of new Set(keysToDelete)) {
      try {
        await deleteFromOSS(key!);
      } catch (error) {
        console.error('Error deleting from OSS:', key, error);
      }
    }

    // 标签集合可能因此变化，失效缓存避免统计滞后
    invalidateTagsCache();

    res.json({ success: true, message: '照片删除成功' });
  } catch (error) {
    console.error('Error deleting photo:', error);
    res.status(500).json({ success: false, message: '删除照片失败' });
  }
});

/**
 * 对被拒绝的照片发起申诉（V4.0.0，需登录）。
 * 约束：仅作品所有者、仅 status=rejected 的照片可申诉；
 * 自动清理（未过审满 30 天）前均可申诉，同一作品 7 天内最多 2 次（V4.15.0）；
 * 该照片已存在 pending 状态申诉时返回 409（撤回后可重新发起）；
 * reason 必填。申诉创建后由管理侧 PUT /api/admin/appeals/:id/decide 裁决。
 * @param id 照片 ID
 * @body reason 申诉理由（必填）
 */
router.post('/:id/appeal', requireVerifiedEmail, async (req, res) => {
  try {
    const { id } = req.params;

    // 强制登录：与点赞/删除同口径，用 loadAuthUser 统一认证
    const { user: authUser, error: authErr } = await loadAuthUser(req);
    if (authErr || !authUser) {
      return res.status(authErr?.status || 401).json({
        success: false,
        message: authErr?.message || '请先登录后申诉',
        code: authErr?.code || 'AUTH_REQUIRED',
      });
    }

    const photo = await db.get<{ id: string; user_id: string | null; status: string; title: string; created_at: string }>(
      'SELECT id, user_id, status, title, created_at FROM photos WHERE id = ?',
      id
    );
    if (!photo) {
      return res.status(404).json({ success: false, message: '照片不存在' });
    }

    // 仅作品所有者可申诉
    if (photo.user_id !== authUser.id) {
      return res.status(403).json({ success: false, message: '仅作品所有者可发起申诉' });
    }

    // 仅被拒绝的作品可申诉
    if (photo.status !== 'rejected') {
      return res.status(400).json({ success: false, message: '仅未通过审核的作品可发起申诉' });
    }

    // V4.15.0（Q11）：自动清理前均可申诉；同一作品 7 天内最多申诉 2 次
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const recentAppeals = await db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM appeals WHERE photo_id = ? AND user_id = ? AND created_at >= ?',
      [id, authUser.id, weekAgo]
    );
    if ((recentAppeals?.count ?? 0) >= 2) {
      return res.status(429).json({
        success: false,
        code: 'APPEAL_WEEKLY_LIMIT',
        message: '同一作品 7 天内最多申诉 2 次，请稍后再试',
      });
    }

    // 同一照片存在待处理申诉时不可重复发起（撤回/裁决后可再次发起）
    const pendingAppeal = await db.get<{ id: string }>(
      "SELECT id FROM appeals WHERE photo_id = ? AND status = 'pending'",
      id
    );
    if (pendingAppeal) {
      return res.status(409).json({
        success: false,
        code: 'APPEAL_IN_PROGRESS',
        message: '该作品已有待处理的申诉，请耐心等待裁决',
      });
    }

    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ success: false, message: '请填写申诉理由' });
    }

    const appealId = crypto.randomUUID();
    await db.run(
      "INSERT INTO appeals (id, photo_id, user_id, reason, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
      [appealId, id, authUser.id, reason.trim(), new Date().toISOString()]
    );

    res.status(201).json({
      success: true,
      message: '申诉已提交，请等待管理员裁决',
      data: { appeal_id: appealId },
    });
  } catch (error) {
    console.error('Error creating appeal:', error);
    res.status(500).json({ success: false, message: '提交申诉失败' });
  }
});

// ── photo_views 旧记录定时清理 ─────────────────────────────────────────────
// 去重窗口 24h，保留 7 天足够回溯；每小时清理一次 7 天前的旧记录避免表无限增长
const PHOTO_VIEWS_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
setInterval(() => {
  const cutoff = Date.now() - PHOTO_VIEWS_RETENTION_MS;
  db.run('DELETE FROM photo_views WHERE last_viewed_at < ?', cutoff)
    .then(() => console.log(`[PhotoViews] Cleaned records older than 7 days (cutoff=${new Date(cutoff).toISOString()})`))
    .catch(err => console.error('[PhotoViews] Cleanup failed:', err));
}, 60 * 60 * 1000); // 每小时

export default router;
