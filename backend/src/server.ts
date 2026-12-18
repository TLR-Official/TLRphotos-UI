/**
 * @file server.ts
 * @description TLRphotos 后端服务入口文件。
 *              负责 Express 应用装配：加载环境变量、注册全局中间件、
 *              挂载业务路由、暴露静态资源、启动定时清理任务，
 *              并在启动时按序初始化数据库、标签库、超级管理员。
 */
import dotenv from 'dotenv';
// 加载 .env 文件中的环境变量到 process.env
dotenv.config();

import express from 'express';
import path from 'path';
import photosRouter from './routes/photos';
import aircraftRouter from './routes/aircraft';
import articlesRouter from './routes/articles';
import columnRouter from './routes/column';
import authRouter from './routes/auth';
import tagsRouter from './routes/tags';
import adminRouter from './routes/admin';
import adminInvitesRouter from './routes/adminInvites';
import commentsRouter from './routes/comments';
import adminCommentsRouter from './routes/adminComments';
import forumRouter from './routes/forum';
import adminForumRouter from './routes/adminForum';
import verificationRouter from './routes/verification';
import everosRouter from './routes/everos';
import notificationsRouter from './routes/notifications';
import myAppealsRouter from './routes/myAppeals';
import aboutRouter from './routes/about';
import newsRouter, { adminNewsRouter } from './routes/news';
import usersRouter from './routes/users';
import announcementsRouter, { adminAnnouncementsRouter } from './routes/announcements';
import siteContentRouter, { adminSiteContentRouter } from './routes/siteContent';
// 本地上传目录（头像等）：与 auth 路由 multer 写入目录共用同一常量
import { UPLOADS_DIR } from './config/paths';
// V4.10.1：公开配置（高德地图 Key 运行时下发，仅返回客户端公开凭证）
import publicConfigRouter from './routes/publicConfig';
import { commentArchiveService } from './services/commentArchiveService';
import { initDb, db } from './db';
import { initTagsDb } from './db/tagsDb';
import { cleanupExpired } from './services/cookieService';
import { cleanupExpiredVerifications } from './services/verificationService';
import { cleanupExpiredCodes } from './services/otpService';
import { cleanupOldNotifications } from './services/notificationService';
import { expireHotPhotos } from './services/hotExpiryService';
import { cleanupUnreviewedPhotos } from './services/photoCleanupService';
import {
  cleanupExpiredUploadIntents,
  startPhotoProcessWorker,
} from './services/photoProcessService';
import {
  initSuperAdmin,
  checkAdminJwtConfig,
  detectExposedSuperPassword,
} from './services/adminService';
import { memoryManager } from './services/memoryManager';
import { startMetricsMonitor } from './services/metricsService';
import { notFoundHandler, errorHandler } from './middleware/errorHandler';
import { corsWhitelist } from './middleware/corsWhitelist';
import { degradedModeMiddleware } from './middleware/degradedMode';

const app = express();
// 信任 nginx 代理写入的 X-Forwarded-For（nginx 已覆写为不可伪造的 CF-Connecting-IP）
app.set('trust proxy', true);
// 隐藏 Express 指纹头（V1.10.1：X-Powered-By 不再回传）
app.disable('x-powered-by');
// 服务端口：优先读取环境变量，默认 3001
const PORT = parseInt(process.env.PORT || '3001', 10);

// 全局中间件：跨域白名单（V1.10.1：由 * 收紧为本站域名白名单）、
// JSON 解析、URL 编码解析
//
// V4.17.10 安全加固：全局 JSON 限额由 50mb 收紧到 1mb。
// 历史上 50mb 是为了「兼容大图 Base64 上传」，但该链路早已改为
// OSS 预签名直传（浏览器 XHR PUT 原图，不经过 Node 的 JSON 解析），
// 全项目已无任何 base64 图片上传入口。50mb 的全局解析上限意味着
// 任意匿名 POST 一个 50MB JSON 就会在进入路由与限流之前被完整解析进内存，
// 几十个并发即可让 2C/3.5G 的机器 OOM，属未授权的可用性攻击面。
// 新闻正文（Markdown）等确有较大文本的接口单独放宽到 5mb。
app.use(corsWhitelist);
app.use('/api/admin/news', express.json({ limit: '5mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// 请求超时中间件：120 秒后强制返回 504，避免长耗时请求占用连接
app.use((req, res, next) => {
  res.setTimeout(120000, () => {
    console.error('Request timeout:', req.method, req.originalUrl);
    res.status(504).json({ success: false, message: '请求超时，请重试' });
  });
  next();
});

// V4.9.0：降级开关（DEGRADED_MODE=on 时拦截非核心模块的写请求，核心链路与读请求放行）
app.use('/api', degradedModeMiddleware);

// 业务路由挂载：每个路由对应一组 /api/* 接口（含 V1.8.0 人机验证路由）
app.use('/api/auth', authRouter);
app.use('/api/photos', photosRouter);
// V4.6.0：注册号 → 机型/航司 查询（上传表单实时回显）
app.use('/api/aircraft', aircraftRouter);
app.use('/api/articles', articlesRouter);
app.use('/api/column', columnRouter);
app.use('/api/tags', tagsRouter);
// 评论管理须先于 /api/admin 挂载（更具体路径优先）
app.use('/api/admin/comments', adminCommentsRouter);
// V4.0.0：新闻管理端须先于 /api/admin 挂载（更具体路径优先）
app.use('/api/admin/news', adminNewsRouter);
// V4.1.0：公告管理端须先于 /api/admin 挂载（更具体路径优先）
app.use('/api/admin/announcements', adminAnnouncementsRouter);
app.use('/api/admin/site-content', adminSiteContentRouter);
// V4.7.0：邀请码管理须先于 /api/admin 挂载（更具体路径优先，仅 super）
app.use('/api/admin/invites', adminInvitesRouter);
app.use('/api/admin', adminRouter);
app.use('/api/comments', commentsRouter);
app.use('/api/forum', forumRouter);
app.use('/api/admin/forum', adminForumRouter);
app.use('/api/verification', verificationRouter);
app.use('/api/everos', everosRouter);
// V4.0.0：通知中心 / 我的申诉 / 关于我们站点统计 / 新闻区公开端
app.use('/api/notifications', notificationsRouter);
app.use('/api/my-appeals', myAppealsRouter);
app.use('/api/about', aboutRouter);
app.use('/api/news', newsRouter);
// V4.1.0：公开用户主页 / 公告横幅
app.use('/api/users', usersRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api', siteContentRouter);
// V4.10.1：公开配置（地图 Key 等客户端公开凭证，未配置时返回 null）
app.use('/api/config', publicConfigRouter);

// 静态资源：文章 Markdown 原文与上传文件目录
// V4.16.1：头像上传目录修正为 backend/uploads（原 ../.. 指向仓库根目录，导致 /uploads 全部 404）
app.use('/articles', express.static(path.join(__dirname, '../../articles')));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));

// 健康检查端点：用于负载均衡与监控探活
app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'TLRphotos API is running', timestamp: new Date().toISOString() });
});

// 内存状态快照：仅管理员可访问，用于管理后台展示
app.get('/api/admin/memory/snapshot', async (req: any, res) => {
  // 直接复用管理员鉴权
  try {
    const { verifyAdminToken } = require('./services/adminService');
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const admin = await verifyAdminToken(token);
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    res.json({ success: true, data: memoryManager.takeSnapshot() });
  } catch (err) {
    res.status(500).json({ success: false, message: (err as Error).message });
  }
});

// 手动触发内存释放：仅管理员可访问
app.post('/api/admin/memory/release', express.json(), async (req: any, res) => {
  try {
    const { verifyAdminToken } = require('./services/adminService');
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const admin = await verifyAdminToken(token);
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    const forced = (req.body?.level as 'soft' | 'medium' | 'hard') || undefined;
    const level = memoryManager.triggerRelease(forced);
    res.json({ success: true, data: { triggered: level, snapshot: memoryManager.takeSnapshot() } });
  } catch (err) {
    res.status(500).json({ success: false, message: (err as Error).message });
  }
});

// V1.10.1：未匹配的 /api 路径返回规范 404 JSON；全局错误处理统一脱敏
app.use('/api', notFoundHandler);
app.use(errorHandler);

// 定时清理任务句柄：保存以便进程退出时清理，避免句柄泄漏阻止优雅退出
let cleanupTimer: NodeJS.Timeout | null = null;
let cleanupInterval: NodeJS.Timeout | null = null;
// 评论归档作业句柄（V3.0.0：启动一次 + 24h 周期）
let archiveInterval: NodeJS.Timeout | null = null;
// 异步图片处理 Worker 停止函数（V4.13.0）
let stopPhotoWorker: (() => void) | null = null;

/**
 * 调度过期会话清理任务。
 * 启动时立即执行一次，之后对齐到下一个午夜 0 点，
 * 再以 24 小时为周期循环执行，保证过期 Cookie 及时清理。
 */
function scheduleCleanup() {
  const runCleanup = async () => {
    try {
      const deletedCount = await cleanupExpired();
      console.log(`[Cleanup] Deleted ${deletedCount} expired sessions at ${new Date().toISOString()}`);
      // 同步清理已过期的人机验证状态记录，防止 user_verifications 表无限膨胀
      const verifiedDeleted = await cleanupExpiredVerifications();
      if (verifiedDeleted > 0) {
        console.log(`[Cleanup] Deleted ${verifiedDeleted} expired verifications at ${new Date().toISOString()}`);
      }
      // 同步清理 7 天前的登录验证码记录（含过期与已消费），防止 verification_codes 表膨胀
      await cleanupExpiredCodes();
      // V4.0.0：同步清理 90 天前的已读通知，防止 notifications 表膨胀
      const notificationsDeleted = await cleanupOldNotifications();
      if (notificationsDeleted > 0) {
        console.log(`[Cleanup] Deleted ${notificationsDeleted} old read notifications at ${new Date().toISOString()}`);
      }
      // V4.12.0：热门时效到期自动取消（PRD 4.2）
      const expiredHot = await expireHotPhotos(db);
      if (expiredHot > 0) {
        console.log(`[Cleanup] Expired ${expiredHot} hot photos at ${new Date().toISOString()}`);
      }
      // V4.12.0：待审核超过 30 天的作品自动清理（PRD 7.3）
      const cleaned = await cleanupUnreviewedPhotos(db);
      if (cleaned.photos > 0) {
        console.log(
          `[Cleanup] Removed ${cleaned.photos} unreviewed photos (${cleaned.objects} objects) at ${new Date().toISOString()}`,
        );
      }
      // V4.13.0：清理超期的预签名上传凭证（PRD 4.5）
      const intents = await cleanupExpiredUploadIntents(db);
      if (intents > 0) {
        console.log(`[Cleanup] Removed ${intents} expired upload intents at ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('[Cleanup] Failed to clean up expired sessions:', error);
    }
  };

  // 启动时立即清理一次，避免服务重启后过期数据残留
  runCleanup();

  // 计算距离下一个午夜 0 点的毫秒数，作为首次定时任务的延迟
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const delay = midnight.getTime() - now.getTime();

  // 延迟对齐到午夜后，再以 24 小时为周期循环执行
  cleanupTimer = setTimeout(() => {
    runCleanup();
    cleanupInterval = setInterval(runCleanup, 24 * 60 * 60 * 1000);
  }, delay);
}

/**
 * 调度评论每日归档作业（V3.0.0）。
 * 服务启动后执行一次（延迟 30s，避开启动高峰），之后每 24 小时执行一次。
 * 单实例保障：进程内作业锁防重入；systemd 单服务实例防多进程并发。
 * 归档仅迁移 retain_until 已到期的非 pinned 线程，作业失败不影响主服务。
 */
function scheduleArchiveJob() {
  const runArchive = async () => {
    try {
      const result = await commentArchiveService.runArchiveJob(db);
      console.log(
        `[CommentArchive] 归档作业完成: 归档 ${result.archivedRootIds.length} 个线程, 扫描 ${result.scanned} 个到期线程`
      );
    } catch (error) {
      console.error('[CommentArchive] 归档作业失败:', error);
    }
  };

  // 启动后延迟执行一次
  setTimeout(runArchive, 30 * 1000);
  archiveInterval = setInterval(runArchive, 24 * 60 * 60 * 1000);
}

/**
 * 优雅退出：清理定时任务句柄后退出进程。
 * 避免句柄残留导致 process.exit 无法正常退出。
 */
function gracefulShutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    cleanupTimer = null;
  }
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
  }
  if (archiveInterval) {
    clearInterval(archiveInterval);
    archiveInterval = null;
  }
  if (stopPhotoWorker) {
    stopPhotoWorker();
    stopPhotoWorker = null;
  }
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

/**
 * 启动服务器主流程。
 * 按序完成：主数据库初始化 → 标签库初始化 → 超级管理员初始化 →
 * 过期会话清理调度 → HTTP 服务监听。
 * 任一前置步骤失败则立即退出进程，避免服务在不完整状态下运行。
 */
const startServer = async () => {
  try {
    await initDb();
    await initTagsDb();
    await initSuperAdmin();
    // 管理员 JWT 配置自检：密钥缺失/过短直接拒绝启动
    checkAdminJwtConfig();
    // V4.17.3 安全修复：用户 JWT 密钥同样做 fail-closed 校验。
    //
    // 历史缺口：authService.ts 曾用 `process.env.JWT_SECRET || 'your-secret-key-change-in-production'`
    // 作为兜底，该字符串公开在源码中。一旦部署时漏配 JWT_SECRET（backend/.env.example
    // 早期版本根本没有这一项），任何人都能用这个公开密钥签发任意 userId 的 token，
    // 冒充包括管理员在内的任意账号。管理员侧一直有此校验，用户侧却没有，属明显不对称。
    //
    // 现要求：必须配置且长度 ≥ 32，否则拒绝启动（与 ADMIN_JWT_SECRET 同口径）。
    {
      const userSecret = process.env.JWT_SECRET;
      if (!userSecret || userSecret.trim().length < 32) {
        console.error(
          '[Auth] JWT_SECRET 未配置或长度不足 32 字符，拒绝启动。' +
            '请生成强随机密钥：openssl rand -hex 32，并写入 backend/.env'
        );
        process.exit(1);
      }
    }
    // 公开默认密码暴露检测：命中则对超管置强制改密标记
    if (process.env.ADMIN_FORCE_CHANGE_PASSWORD === 'on') {
      const exposed = await detectExposedSuperPassword();
      if (exposed) {
        console.warn('[Admin] 检测到超级管理员仍使用已公开默认密码，已置强制改密标记');
      }
    }
    scheduleCleanup();
    // V3.0.0：评论归档作业（启动一次 + 24h 周期）
    scheduleArchiveJob();
    // V4.13.0：异步水印/压缩 Worker（PRD 4.5 方案 A，SQLite 任务表 + 进程内轮询）
    stopPhotoWorker = startPhotoProcessWorker(db);
    // 启动内存自动释放管理器（30s 采样，分级触发 GC / sharp缓存清理 / 自重启）
    memoryManager.start();
    // V4.9.0：启动核心链路的成功率/CPU/内存指标采样与多级告警
    startMetricsMonitor();
    // 仅监听 127.0.0.1：外部访问统一经由 Nginx 反向代理（HTTPS），
    // 避免后端 API 直接暴露在公网，绕过管理后台的访问控制
    app.listen(PORT, '127.0.0.1', () => {
      console.log(`TLRphotos backend server running on http://127.0.0.1:${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
