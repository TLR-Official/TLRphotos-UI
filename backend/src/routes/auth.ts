/**
 * @file auth.ts
 * @description 用户认证路由模块（V2.0.0：纯邮箱认证体系，全面移除手机验证码）。
 *              覆盖邮箱验证码发送、注册、登录（两段式：密码 + 邮箱验证码，每次登录均须验码）、
 *              无邮箱/换邮箱绑定、登出、令牌刷新、当前用户信息维护、修改密码、上传头像、
 *              查看指定用户公开资料与照片、用户仪表盘统计等场景。
 *              鉴权统一基于 Bearer Token + Session Token 双令牌机制。
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import {
  register,
  getUserById,
  updateUser,
  changePassword,
  updateAvatar,
  findUserByEmail,
  isValidEmail,
  verifyPasswordOnly,
  issueLoginResult,
  loadAuthUser,
  markEmailVerified,
  bindUserEmail,
  InviteCodeInvalidError,
} from '../services/authService';
import { validateInviteCode } from '../services/inviteCodeService';
import { getSession, updateLastActive, deleteSession } from '../services/cookieService';
import {
  isTestBypass,
  verifyTurnstileToken,
  getValidVerification,
  saveVerification,
  clearVerification,
  ensureHumanVerified,
  getVerificationIp,
} from '../services/verificationService';
import { createCodeRecord, verifyCode, maskTarget } from '../services/otpService';
import type { OtpScene } from '../services/otpService';
import { sendMailCode } from '../services/aliMailService';
import type { OtpServiceError } from '../services/aliMailService';
import { db } from '../db';
import { resolveRegion } from '../services/regionService';
import { clearExpiredBan } from '../services/penaltyService';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import sharp from 'sharp';
import { UPLOADS_DIR } from '../config/paths';
import { getProxyUrl } from '../utils/url';
import { createRateLimiter } from '../middleware/rateLimit';
import { createConcurrencyGate } from '../middleware/loadGuard';
import { recordOutcome } from '../services/metricsService';

// V1.10.1：认证口限速，按 IP 每窗口 10 次，抑制凭据爆破与类型探测
const authLimiter = createRateLimiter({ max: 10, message: '尝试过于频繁，请稍后再试' });

// V4.9.0：注册并发闸门。bcrypt 为 CPU 密集型，2 核服务器同时超过 4 个注册会显著拉长响应；
// 超限直接 503 + Retry-After，避免请求排队堆积占内存。
const registerGate = createConcurrencyGate({
  max: Number(process.env.REGISTER_MAX_CONCURRENCY) || 4,
  code: 'REGISTER_BUSY',
  message: '注册请求过多，请稍后重试',
  retryAfterSeconds: 10,
  onReject: () => recordOutcome('register', 503, 0),
});

// 邮箱验证码发送口三层限速 —— 每邮箱 60s 1 次（冷却）、每邮箱每小时 5 次、每 IP 每小时 20 次
// 三层独立限速器实例叠加，任一超限即 429；测试环境（NODE_ENV=test）限速器默认放行
const emailKey = (req: express.Request) =>
  `email:${typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''}`;
const otpCooldownLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 1,
  message: '发送过于频繁，请 60 秒后再试',
  keyFn: emailKey,
});
const otpTargetHourLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  max: 5,
  message: '该邮箱获取验证码过于频繁，请稍后再试',
  keyFn: emailKey,
});
const otpIpHourLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  max: 20,
  message: '验证码请求过于频繁，请稍后再试',
});

const JWT_SECRET = process.env.JWT_SECRET || '';
// JWT 有效期：固定 24 小时，过期后通过 refresh 接口续签
const JWT_EXPIRES_IN = '24h';

/**
 * 获取客户端真实 IP。
 * 优先读取反向代理设置的 x-forwarded-for / x-real-ip 头，
 * 兜底使用 socket 远端地址，用于会话审计与风控。
 */
function getClientIp(req: express.Request): string {
  const ip = req.headers['x-forwarded-for'] ||
             req.headers['x-real-ip'] ||
             req.socket.remoteAddress ||
             'unknown';
  return Array.isArray(ip) ? ip[0] : ip;
}

/**
 * 登录/注册成功后采集用户归属省份（V4.1.0）。
 * 取 X-Forwarded-For 首段 → 离线 IP 库解析省份（无外部网络请求，失败存「未知」）→
 * 写 users.region（只存省份、不落明文 IP）。任何异常吞掉，不影响登录主流程。
 */
async function recordUserRegion(userId: string, req: express.Request): Promise<void> {
  try {
    const xff = req.headers['x-forwarded-for'];
    const firstSegment = (Array.isArray(xff) ? xff[0] : xff || '').split(',')[0].trim();
    const region = resolveRegion(firstSegment);
    await db.run('UPDATE users SET region = ?, updated_at = ? WHERE id = ?', [
      region,
      new Date().toISOString(),
      userId,
    ]);
  } catch {
    // 归属地采集失败不阻塞登录
  }
}

// 头像上传 multer 配置：磁盘存储 + 5MB 限制 + 仅允许 JPG/PNG/WebP
// V4.16.1：磁盘存储使用带扩展名的唯一文件名（静态服务按扩展名返回正确 Content-Type），
// 写入目录与 server.ts 的 /uploads 静态目录共用 UPLOADS_DIR，杜绝目录推导不一致。
const AVATAR_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = AVATAR_EXT_BY_MIME[file.mimetype] ?? '';
    cb(null, `avatar-${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage: avatarStorage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('只允许上传 JPG、PNG 或 WebP 格式的图片'));
    }
  },
});

/**
 * 头像上传中间件：把 multer 的文件过大 / 类型不支持等错误统一转为 JSON 业务错误，
 * 避免落到全局错误处理返回 500 或 HTML，前端可据此展示明确提示。
 */
const handleAvatarUpload = (req: any, res: any, next: any) => {
  upload.single('avatar')(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          code: 'AVATAR_TOO_LARGE',
          message: '头像图片不能超过 5MB，请压缩后重试',
        });
      }
      return res.status(400).json({
        success: false,
        code: 'AVATAR_UPLOAD_FAILED',
        message: '头像上传失败，请重试',
      });
    }
    return res.status(400).json({
      success: false,
      code: 'AVATAR_UNSUPPORTED_TYPE',
      message: err?.message || '只允许上传 JPG、PNG 或 WebP 格式的图片',
    });
  });
};

/**
 * 清理 multer 保存到磁盘的临时文件。
 * 头像上传成功路径会保留文件作为正式头像，仅在错误路径或 early return 时调用本函数清理残留临时文件。
 */
const cleanupTempFile = (req: any) => {
  if (req.file?.path) {
    fs.unlink(req.file.path, (err: any) => {
      if (err) console.error('Failed to cleanup temp file:', err);
    });
  }
};

/**
 * 删除被替换的旧头像本地文件（仅处理 /uploads/ 下的相对路径，外部 URL 或默认头像忽略）。
 * 失败不影响主流程，异步静默处理。
 */
const removeLocalAvatarFile = (avatarUrl?: string | null) => {
  if (!avatarUrl || !avatarUrl.startsWith('/uploads/')) return;
  const filename = path.basename(avatarUrl.slice('/uploads/'.length));
  const filePath = path.join(UPLOADS_DIR, filename);
  if (path.dirname(path.resolve(filePath)) !== path.resolve(UPLOADS_DIR)) return;
  fs.promises.unlink(filePath).catch(() => {
    // 旧文件不存在或已被清理时忽略
  });
};

// ==================== 短期票据（login_ticket / bind_ticket，HMAC 签名） ====================
/** 票据有效期：10 分钟（密码通过后须在该窗口内完成验证码确认或邮箱绑定） */
const TICKET_TTL_MS = 10 * 60 * 1000;

/** 票据载荷（HMAC 签名保护，密钥 = JWT_SECRET） */
interface TicketPayload {
  userId: string;
  typ: 'login' | 'bind';
  exp: number;
  ip: string;
}

/**
 * 生成短期票据：格式 `${base64url(JSON payload)}.${hmac}`。
 * payload 含 userId / 类型 / 过期时间戳 / 客户端 IP，HMAC-SHA256 防篡改。
 */
function signTicket(typ: TicketPayload['typ'], userId: string, ip: string): string {
  const payload: TicketPayload = { userId, typ, exp: Date.now() + TICKET_TTL_MS, ip };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/**
 * 校验短期票据：格式、HMAC 签名（恒时比较）、类型、过期时间、IP 匹配。
 * 返回 null 表示无效；有效返回载荷。
 */
function verifyTicket(ticket: string, typ: TicketPayload['typ'], ip: string): TicketPayload | null {
  const dotIndex = ticket.lastIndexOf('.');
  if (dotIndex <= 0) return null;
  const body = ticket.slice(0, dotIndex);
  const sig = ticket.slice(dotIndex + 1);
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload: TicketPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TicketPayload;
  } catch {
    return null;
  }
  if (
    typeof payload.userId !== 'string' ||
    payload.typ !== typ ||
    typeof payload.exp !== 'number' ||
    typeof payload.ip !== 'string'
  ) {
    return null;
  }
  if (payload.exp <= Date.now()) return null;
  if (payload.ip !== ip) return null;
  return payload;
}

/** 统一错误响应：{ success:false, message, code } */
function sendError(res: express.Response, status: number, code: string, message: string) {
  return res.status(status).json({ success: false, message, code });
}

/** 验证码校验失败原因码 → 统一错误响应 */
function sendOtpError(
  res: express.Response,
  result: { ok: boolean; error?: string }
): boolean {
  if (result.ok) return false;
  switch (result.error) {
    case 'OTP_NOT_FOUND':
    case 'OTP_EXPIRED':
    case 'OTP_INVALID':
      sendError(res, 400, 'OTP_EXPIRED', '验证码已过期，请重新获取');
      return true;
    case 'OTP_MISMATCH':
      sendError(res, 400, 'OTP_MISMATCH', '验证码错误');
      return true;
    case 'OTP_LOCKED':
    default:
      sendError(res, 400, 'OTP_LOCKED', '验证码错误次数过多，请重新获取');
      return true;
  }
}

/** 构造与登录一致的响应用户体（剔除敏感字段） */
function buildLoginResponseUser(u: any) {
  return {
    id: u.id,
    email: u.email ?? null,
    username: u.username ?? null,
    avatar_url: u.avatar_url ?? null,
    email_verified: u.email_verified ?? 0,
    // V4.7.0：邀请码授予的称号与关联邀请码 ID（未授予为 null）
    title: u.title ?? u.user_title ?? null,
    invite_code_id: u.invite_code_id ?? null,
  };
}

const router = express.Router();

/**
 * 发送邮箱验证码（V2.0.0）。
 * 入参 { email, scene, turnstile_token }；场景仅限：
 *  - login：邮箱必须已注册，否则 404 EMAIL_NOT_REGISTERED；
 *  - register：邮箱必须未注册，否则 409 ALREADY_REGISTERED；
 *  - bind_email：须持有效 bind_ticket（登录第一段无邮箱时签发）或 JWT（已登录换邮箱），
 *    且邮箱未被其他账号占用。
 * 三层限速（邮箱 60s 冷却 / 邮箱每小时 5 次 / IP 每小时 20 次）+ Turnstile 人机验证。
 * 明文码仅在内存中传递给邮件发送通道，发送失败时作废旧记录后抛错，绝不入库、不落日志。
 */
router.post('/email/code/send', otpCooldownLimiter, otpTargetHourLimiter, otpIpHourLimiter, async (req, res) => {
  try {
    const { email, scene, turnstile_token, tokens, bind_ticket } = req.body ?? {};

    // 严格入口校验：类型 + 长度上限，拦截类型混淆
    if (typeof email !== 'string' || typeof scene !== 'string') {
      return sendError(res, 400, 'INVALID_PARAMS', '请求参数格式不正确');
    }
    if (!['login', 'register', 'bind_email'].includes(scene)) {
      return sendError(res, 400, 'INVALID_PARAMS', '不支持的业务场景');
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (trimmedEmail.length > 254 || !isValidEmail(trimmedEmail)) {
      return sendError(res, 400, 'INVALID_PARAMS', '请输入正确的邮箱地址');
    }

    if (scene === 'bind_email') {
      // 绑定场景：bind_ticket 或 JWT 至少有一，且邮箱未被他人占用
      const vIp = getVerificationIp(req);
      let binderId: string | null = null;
      if (typeof bind_ticket === 'string') {
        const payload = verifyTicket(bind_ticket, 'bind', vIp);
        binderId = payload?.userId || null;
      } else {
        const { user } = await loadAuthUser(req);
        binderId = user?.id || null;
      }
      if (!binderId) {
        return sendError(res, 401, 'UNAUTHORIZED', '绑定凭证已失效，请重新登录');
      }
      const conflict = await findUserByEmail(trimmedEmail);
      if (conflict && conflict.id !== binderId) {
        return sendError(res, 409, 'ALREADY_REGISTERED', '该邮箱已被其他账号绑定');
      }
    }

    // V4.17.9 安全修复：Turnstile 人机验证**前移**，先于邮箱存在性判断。
    //
    // 历史缺陷：邮箱存在性检查（login 不存在返回 404 EMAIL_NOT_REGISTERED、
    // register 已存在返回 409 ALREADY_REGISTERED）位于 Turnstile 校验之前，
    // 导致任意匿名请求**无需携带任何 turnstile_token** 即可批量判定
    // 「某邮箱是否为本站用户」—— 既可被用于隐私探测，也为精准钓鱼/撞库定向。
    // 现调整为：格式校验 → Turnstile → 存在性判断 → 发码。
    if (!isTestBypass(tokens)) {
      const verdict = await verifyTurnstileToken(
        turnstile_token,
        scene === 'register' ? 'register' : 'login',
        getVerificationIp(req)
      );
      if (!verdict.ok) {
        return sendError(res, verdict.status, 'HUMAN_VERIFICATION_REQUIRED', verdict.message);
      }
    }

    // 人机验证通过后再判断邮箱注册状态（非 bind_email 场景）
    if (scene !== 'bind_email') {
      const existing = await findUserByEmail(trimmedEmail);
      if (scene === 'login' && !existing) {
        return sendError(res, 404, 'EMAIL_NOT_REGISTERED', '该邮箱未注册');
      }
      if (scene === 'register' && existing) {
        return sendError(res, 409, 'ALREADY_REGISTERED', '该邮箱已被注册');
      }
    }

    // 生成验证码记录（入库仅存哈希，channel 固定 mail），随后发送邮件
    const ip = getVerificationIp(req);
    const code = await createCodeRecord(trimmedEmail, scene as OtpScene, ip);
    try {
      const sceneLabel = scene === 'register' ? '注册验证' : scene === 'bind_email' ? '绑定邮箱' : '登录验证';
      await sendMailCode(trimmedEmail, code, 10, sceneLabel);
    } catch (sendErr) {
      // 发送失败：作废刚创建的记录（置 used_at），避免残留可校验的死码，再向上抛错
      await db.run(
        'UPDATE verification_codes SET used_at = ? WHERE target = ? AND scene = ? AND used_at IS NULL',
        [new Date().toISOString(), trimmedEmail, scene]
      );
      throw sendErr;
    }

    // 日志仅记录脱敏目标，禁止明文码 / 完整邮箱落日志
    console.log(`[OTP] 邮箱验证码已发送: scene=${scene} target=${maskTarget(trimmedEmail)}`);

    return res.json({
      success: true,
      data: {
        channel: 'mail',
        cooldown: 60,
        expires_minutes: 10,
        target: maskTarget(trimmedEmail),
      },
    });
  } catch (error) {
    // 邮件服务错误（含未配置 503 / 发送失败 502）：按携带的 status/code 透传，客户端提示已脱敏
    const mailErr = error as OtpServiceError;
    if (typeof mailErr?.status === 'number' && typeof mailErr?.code === 'string') {
      return sendError(res, mailErr.status, mailErr.code, mailErr.message);
    }
    console.error('Email code send error:', error);
    return sendError(res, 500, 'OTP_SEND_FAILED', '验证码发送失败，请稍后再试');
  }
});

/**
 * 用户注册（V2.0.0：仅邮箱注册）。
 * 入参 { email, password, username?, code, turnstile_token }；
 * 注册前必须通过 verifyCode(email, code, 'register') 校验一次性邮箱验证码；
 * 注册成功即邮箱已确权（email_verified=1），直接签发 JWT 并创建会话（remember=true），
 * 返回结构与登录一致。
 */
router.post('/register', authLimiter, registerGate, async (req, res) => {
  // V4.9.0：注册成功率/延迟埋点（4xx 记为客户端错误，不计入成功率）
  const metricStart = Date.now();
  res.once('finish', () => recordOutcome('register', res.statusCode, Date.now() - metricStart));
  try {
    const { email, password, username, code, turnstile_token, tokens, invite_code } = req.body ?? {};

    // 严格入口校验：类型 + 长度上限，拦截类型混淆导致的引擎错误外泄
    if (typeof email !== 'string' || typeof password !== 'string') {
      return sendError(res, 400, 'INVALID_PARAMS', '请求参数格式不正确');
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      return sendError(res, 400, 'INVALID_PARAMS', '邮箱和密码不能为空');
    }
    if (trimmedEmail.length > 254 || password.length > 200 || !isValidEmail(trimmedEmail)) {
      return sendError(res, 400, 'INVALID_PARAMS', '请输入正确的邮箱地址');
    }
    if (username !== undefined && (typeof username !== 'string' || username.length > 50)) {
      return sendError(res, 400, 'INVALID_PARAMS', '请求参数格式不正确');
    }
    // V4.7.0：邀请码选填；类型/长度先做入口收敛，有效性在 OTP 通过后校验
    if (invite_code !== undefined && invite_code !== null && invite_code !== '') {
      if (typeof invite_code !== 'string' || invite_code.length > 64) {
        return sendError(res, 400, 'INVALID_PARAMS', '邀请码格式不正确');
      }
    }
    // 验证码必填：格式收敛为 6 位数字字符串（防注入 + 提前拦截无效请求）
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return sendError(res, 400, 'OTP_REQUIRED', '请输入 6 位验证码');
    }

    // 人机验证：注册必须先通过 Turnstile（action=register；测试环境可用 tokens 绕过）
    if (!isTestBypass(tokens)) {
      const verdict = await verifyTurnstileToken(turnstile_token, 'register', getVerificationIp(req));
      if (!verdict.ok) {
        return sendError(res, verdict.status, 'HUMAN_VERIFICATION_REQUIRED', verdict.message);
      }
    }

    // 注册验证码校验（scene=register），不落明文码
    const otpResult = await verifyCode(trimmedEmail, code, 'register');
    if (sendOtpError(res, otpResult)) return;

    // V4.7.0：邀请码选填；填写时必须有效，否则拒绝注册（空邀请码正常注册且不授予称号）
    let inviteRef: { id: string } | undefined;
    if (typeof invite_code === 'string' && invite_code.trim()) {
      const inviteVerdict = await validateInviteCode(invite_code);
      if (!inviteVerdict.ok) {
        return sendError(res, 400, 'INVITE_CODE_INVALID', '邀请码无效或已失效');
      }
      inviteRef = { id: inviteVerdict.invite.id };
    }

    const user = await register(trimmedEmail, password, username, inviteRef);

    // 注册成功即完成登录验证：直接签发 JWT + 创建长期会话（remember 默认 true）
    const ipAddress = getClientIp(req);
    const result = await issueLoginResult(user, true, ipAddress);
    // V4.1.0：注册成功采集归属省份（失败不影响注册）
    await recordUserRegion(user.id, req);

    // 建立 168h 人机验证状态（与登录路径一致，注册后高危操作免重复验证）
    await saveVerification('user', user.id, getVerificationIp(req), 'register');

    res.status(201).json({
      success: true,
      data: {
        user: buildLoginResponseUser(result.user),
        token: result.token,
        session_token: result.session_token,
      },
    });
  } catch (error) {
    // V4.7.0：事务内邀请码失效（并发抢用/停用/过期）统一归一化为 400
    if (error instanceof InviteCodeInvalidError || (error as { code?: string })?.code === 'INVITE_CODE_INVALID') {
      return sendError(res, 400, 'INVITE_CODE_INVALID', '邀请码无效或已失效');
    }
    const message = error instanceof Error ? error.message : '';
    // 唯一性冲突（邮箱已注册）归一化为 409
    if (message.includes('已被注册')) {
      return sendError(res, 409, 'ALREADY_REGISTERED', message);
    }
    // V4.17.13：仅回显已知的、面向用户的业务文案；其他错误（如 SQLite
    // `UNIQUE constraint failed: users.email` 这类表结构/内部信息）统一给固定文案，
    // 原实现直接回显 error.message，绕过 errorHandler 的脱敏。
    if (message === '邮箱格式不正确') {
      return sendError(res, 400, 'INVALID_PARAMS', message);
    }
    console.error('Registration error:', error);
    res.status(500).json({ success: false, message: '注册失败，请稍后再试', code: 'REGISTER_FAILED' });
  }
});

/**
 * 用户登录第一步（V2.0.0：仅邮箱，两段式；V3.2.0：邮箱验证码按周期触发）。
 * 入参 { email, password, turnstile_token }。
 * 密码校验通过后不签发 JWT、不创建会话，仅返回 login_ticket（HMAC-SHA256 签名，
 * 绑定 userId + 过期时间 + 客户端 IP，10 分钟有效）。
 * 账号无邮箱（过渡态）时返回 403 EMAIL_BIND_REQUIRED + bind_ticket，
 * 客户端须先调用 /email/code/send（bind_email）再调用 /email/bind 完成绑定与登录。
 * V3.2.0：若用户在 EMAIL_VERIFY_INTERVAL_DAYS（默认 30 天，90 即每三月一次，
 * <=0 恢复每次登录均验证）内已完成过邮箱验证，则跳过 OTP 直接签发 JWT + 会话。
 *
 * 测试兼容（仅 NODE_ENV=test 且 turnstile_token/tokens 命中绕过口径）：
 * 直接签发 JWT + 创建会话，保证测试套件效率。
 */
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { email, password, turnstile_token, tokens } = req.body ?? {};

    // 严格入口校验（同注册），拦截类型混淆导致的引擎错误外泄
    if (typeof email !== 'string' || typeof password !== 'string') {
      return sendError(res, 400, 'INVALID_PARAMS', '请求参数格式不正确');
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      return sendError(res, 400, 'INVALID_PARAMS', '邮箱和密码不能为空');
    }
    if (trimmedEmail.length > 254 || password.length > 200 || !isValidEmail(trimmedEmail)) {
      return sendError(res, 400, 'INVALID_PARAMS', '请输入正确的邮箱地址');
    }

    const ipAddress = getClientIp(req);
    const vIp = getVerificationIp(req);

    // 测试兼容路径：仅测试环境且命中绕过口径时直接签发（生产环境物理关闭）
    const testBypass =
      isTestBypass(tokens) ||
      (process.env.NODE_ENV === 'test' &&
        typeof turnstile_token === 'string' &&
        turnstile_token === (process.env.TEST_BYPASS_TOKEN || ''));

    // 人机验证（fail-closed），按序判断：
    // 1) 测试环境绕过；2) 168h 内已验证、未登出且 IP 未变 → 免重复验证；
    // 3) 否则必须携带有效 Turnstile token（action=login）方可进入密码校验
    if (!testBypass) {
      const userRow = await findUserByEmail(trimmedEmail);
      const verified = userRow ? await getValidVerification('user', userRow.id, vIp) : null;
      if (!verified) {
        const verdict = await verifyTurnstileToken(turnstile_token, 'login', vIp);
        if (!verdict.ok) {
          return sendError(res, verdict.status, 'HUMAN_VERIFICATION_REQUIRED', verdict.message);
        }
      }
    }

    // 第一步：仅校验密码（不签发 JWT / 不创建会话）
    const user = await verifyPasswordOnly(trimmedEmail, password);

    // 测试兼容路径直接完成签发（不走验证码第二步）
    if (testBypass) {
      const result = await issueLoginResult(user, true, ipAddress);
      await recordUserRegion(user.id, req);
      await saveVerification('user', user.id, vIp, 'login');
      return res.json({
        success: true,
        data: {
          user: buildLoginResponseUser(result.user),
          token: result.token,
          session_token: result.session_token,
        },
      });
    }

    // 账号无邮箱：签发 bind_ticket 引导强制绑定（历史过渡态；V2.0.0 迁移后理论上不触发，保留安全兜底）
    if (!user.email) {
      return res.status(403).json({
        success: false,
        code: 'EMAIL_BIND_REQUIRED',
        message: '该账号尚未绑定邮箱，请先完成邮箱绑定',
        data: { bind_ticket: signTicket('bind', user.id, vIp), expires_minutes: 10 },
      });
    }

    // V3.2.0 邮件验证周期化：周期内已完成过邮箱验证的账号跳过 OTP 直接签发。
    // EMAIL_VERIFY_INTERVAL_DAYS：默认 30（每月一次）；置 90 即每三月一次；
    // <=0 或非数字表示每次登录均须验证（V2.0.0 旧行为）。
    // 逐请求读取 env，与 ADMIN_SMS_REQUIRED 紧急开关同口径，改配置重启即生效。
    const intervalDays = Number.parseInt(process.env.EMAIL_VERIFY_INTERVAL_DAYS ?? '30', 10);
    if (Number.isFinite(intervalDays) && intervalDays > 0 && user.last_email_verified_at) {
      const lastVerifiedMs = Date.parse(user.last_email_verified_at);
      if (Number.isFinite(lastVerifiedMs) && Date.now() - lastVerifiedMs < intervalDays * 24 * 60 * 60 * 1000) {
        const result = await issueLoginResult(user, true, ipAddress);
        // V4.1.0：邮箱码直签发路径同样采集归属省份
        await recordUserRegion(user.id, req);
        await saveVerification('user', user.id, vIp, 'login');
        return res.json({
          success: true,
          data: {
            user: buildLoginResponseUser(result.user),
            token: result.token,
            session_token: result.session_token,
          },
        });
      }
    }

    // 第二步前置：返回 login_ticket（10 分钟内完成邮箱验证码确认）
    const loginTicket = signTicket('login', user.id, vIp);

    return res.json({
      success: true,
      data: {
        otp_required: true,
        login_ticket: loginTicket,
        expires_minutes: 10,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    const message = error instanceof Error ? error.message : '登录失败';
    // 封禁 / 禁用 / 密码错误统一为 401（信息不细分回显策略由 authService 控制）
    if (message.includes('已被封禁') || message.includes('已被禁用')) {
      return sendError(res, 401, 'AUTH_REJECTED', message);
    }
    return sendError(res, 401, 'AUTH_FAILED', message);
  }
});

/**
 * 用户登录第二步：邮箱验证码确认（V2.0.0）。
 * 入参 { login_ticket, code }；校验目标固定为该用户 email（客户端不可伪造 target）。
 * 依次校验：login_ticket 签名 / 过期 / IP 匹配 → verifyCode(scene=login)。
 * 通过后 markEmailVerified 完成确权（老用户首次登录即自动确权），
 * 再复用 issueLoginResult 签发 JWT + 创建会话（remember 默认 true），并建立 168h 人机验证状态。
 * 限速：10 次/分/IP，抑制验证码爆破。
 */
router.post('/login/verify', createRateLimiter({ max: 10, message: '尝试过于频繁，请稍后再试' }), async (req, res) => {
  try {
    const { login_ticket, code } = req.body ?? {};

    if (typeof login_ticket !== 'string' || login_ticket.length > 2048) {
      return sendError(res, 400, 'INVALID_TICKET', '登录票据无效，请重新登录');
    }
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return sendError(res, 400, 'OTP_REQUIRED', '请输入 6 位验证码');
    }

    const vIp = getVerificationIp(req);

    // 票据校验：签名（恒时比较）+ 类型 + 过期 + IP 匹配
    const payload = verifyTicket(login_ticket, 'login', vIp);
    if (!payload) {
      return sendError(res, 401, 'INVALID_TICKET', '登录票据已失效，请重新登录');
    }

    // V4.1.0：L3 限时封禁自愈可能重取用户行，声明为 let
    let user = await getUserById(payload.userId);
    if (!user) {
      return sendError(res, 404, 'USER_NOT_FOUND', '用户不存在');
    }
    if (user.banned_at) {
      if (await clearExpiredBan(user.id)) {
        const healed = await getUserById(user.id);
        if (healed) {
          user = healed;
        } else {
          return sendError(res, 404, 'USER_NOT_FOUND', '用户不存在');
        }
      } else {
        return sendError(res, 401, 'USER_BANNED', '该账号已被封禁');
      }
    }
    if (!user.is_active) {
      return sendError(res, 401, 'USER_DISABLED', '用户已被禁用');
    }

    // 校验目标由服务端从用户记录取（不信任客户端传 target）
    if (!user.email) {
      return sendError(res, 403, 'EMAIL_BIND_REQUIRED', '该账号尚未绑定邮箱，请先完成邮箱绑定');
    }

    const otpResult = await verifyCode(user.email, code, 'login');
    if (sendOtpError(res, otpResult)) return;

    // 邮箱确权：老用户首次登录验码通过即置 email_verified=1
    await markEmailVerified(user.id);

    // 签发 JWT + 创建长期会话（remember 默认 true），建立 168h 人机验证状态
    const result = await issueLoginResult(user, true, getClientIp(req));
    // V4.1.0：验证码登录成功采集归属省份
    await recordUserRegion(user.id, req);
    await saveVerification('user', user.id, vIp, 'login');

    return res.json({
      success: true,
      data: {
        user: buildLoginResponseUser(result.user),
        token: result.token,
        session_token: result.session_token,
      },
    });
  } catch (error) {
    console.error('Login verify error:', error);
    return sendError(res, 500, 'LOGIN_FAILED', '登录失败，请稍后再试');
  }
});

/**
 * 绑定 / 更换邮箱（V2.0.0，两种身份凭证）：
 *  - bind_ticket：登录第一段发现账号无邮箱时签发，绑定成功后直接完成登录签发；
 *  - JWT：已登录用户更换邮箱，绑定成功返回更新后的用户资料。
 * 入参 { email, code, bind_ticket? }；邮箱格式校验 + 未被他人占用，
 * 通过 verifyCode(email, code, 'bind_email') 后写入 email 并置 email_verified=1。
 */
router.post('/email/bind', authLimiter, async (req, res) => {
  try {
    const { email, code, bind_ticket, turnstile_token, tokens } = req.body ?? {};

    if (typeof email !== 'string' || typeof code !== 'string') {
      return sendError(res, 400, 'INVALID_PARAMS', '请求参数格式不正确');
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (trimmedEmail.length > 254 || !isValidEmail(trimmedEmail)) {
      return sendError(res, 400, 'INVALID_PARAMS', '请输入正确的邮箱地址');
    }
    if (!/^\d{6}$/.test(code)) {
      return sendError(res, 400, 'OTP_REQUIRED', '请输入 6 位验证码');
    }

    const vIp = getVerificationIp(req);

    // 身份解析：优先 bind_ticket；否则走 JWT
    let ticketUser: { id: string } | null = null;
    if (typeof bind_ticket === 'string') {
      const payload = verifyTicket(bind_ticket, 'bind', vIp);
      ticketUser = payload ? { id: payload.userId } : null;
      if (!ticketUser) {
        return sendError(res, 401, 'INVALID_TICKET', '绑定凭证已失效，请重新登录');
      }
    }

    let authUser: Awaited<ReturnType<typeof loadAuthUser>>['user'] = null;
    if (!ticketUser) {
      const loaded = await loadAuthUser(req);
      if (loaded.error) {
        return sendError(res, loaded.error.status, loaded.error.code, loaded.error.message);
      }
      authUser = loaded.user;
      if (!authUser) {
        return sendError(res, 401, 'UNAUTHORIZED', '请先登录');
      }
    }

    const targetUserId = ticketUser?.id || authUser!.id;

    // 人机验证（确认步同发码步要求一致；测试环境可绕过）
    if (!isTestBypass(tokens)) {
      const verdict = await verifyTurnstileToken(turnstile_token, 'login', vIp);
      if (!verdict.ok) {
        return sendError(res, verdict.status, 'HUMAN_VERIFICATION_REQUIRED', verdict.message);
      }
    }

    // 查重：邮箱已被其他账号绑定 → 409
    const conflict = await findUserByEmail(trimmedEmail);
    if (conflict && conflict.id !== targetUserId) {
      return sendError(res, 409, 'ALREADY_REGISTERED', '该邮箱已被其他账号绑定');
    }

    const otpResult = await verifyCode(trimmedEmail, code, 'bind_email');
    if (sendOtpError(res, otpResult)) return;

    await bindUserEmail(targetUserId, trimmedEmail);

    // bind_ticket 路径：绑定即完成登录，签发 JWT + 会话
    if (ticketUser) {
      const boundUser = await getUserById(targetUserId);
      if (!boundUser) {
        return sendError(res, 404, 'USER_NOT_FOUND', '用户不存在');
      }
      const result = await issueLoginResult(boundUser, true, getClientIp(req));
      // V4.1.0：绑定邮箱完成登录路径同样采集归属省份
      await recordUserRegion(boundUser.id, req);
      await saveVerification('user', boundUser.id, vIp, 'login');
      return res.json({
        success: true,
        data: {
          user: buildLoginResponseUser(result.user),
          token: result.token,
          session_token: result.session_token,
        },
      });
    }

    // JWT 路径：返回更新后的用户资料
    const updated = await getUserById(targetUserId);
    return res.json({
      success: true,
      data: {
        id: updated!.id,
        email: updated!.email,
        username: updated!.username,
        avatar_url: updated!.avatar_url,
        email_verified: updated!.email_verified,
      },
    });
  } catch (err) {
    console.error('Email bind error:', err);
    return sendError(res, 500, 'BIND_FAILED', '绑定邮箱失败，请稍后再试');
  }
});

/**
 * /me 系列路由的统一认证入口。
 *
 * 历史问题：`GET /me`、`PUT /me`、`PUT /me/password`、`POST /me/avatar`、
 * `GET /me/photos` 五处各自内联「取 Authorization → verifyToken → getUserById」，
 * 只判断用户是否存在，**不检查 banned_at / is_active**。而管理端封禁时只删除
 * 「记住我」会话，不撤销已签发的 JWT（最长 24h 有效），导致被封禁用户仍可
 * 修改昵称/简介/密码、上传头像、读取自己的作品列表，封禁效果被明显削弱。
 *
 * 本函数复用 loadAuthUser（含封禁/禁用判定与限时封禁到期自愈），
 * 保证这五个接口与其它需鉴权接口的判定口径完全一致。
 *
 * @returns 认证通过返回用户对象；失败时已向客户端写入响应并返回 null
 */
async function requireMeUser(req: express.Request, res: express.Response) {
  const { user, error } = await loadAuthUser(req);
  if (error) {
    res.status(error.status).json({ success: false, message: error.message, code: error.code });
    return null;
  }
  if (!user) {
    res.status(401).json({ success: false, message: '未授权' });
    return null;
  }
  return user;
}

/**
 * 获取当前登录用户信息。
 * 校验 Bearer Token 后返回用户完整资料；若携带 x-session-token 则同步刷新会话活跃时间。
 * @header Authorization Bearer Token
 * @header x-session-token 会话令牌（可选）
 */
router.get('/me', async (req, res) => {
  try {
    // 统一走 requireMeUser：含封禁/禁用判定，与其它需鉴权接口口径一致
    const user = await requireMeUser(req, res);
    if (!user) return;

    // 携带会话令牌时刷新 last_active_at，避免会话因长时间未操作而过期
    const sessionToken = req.headers['x-session-token'] as string;
    if (sessionToken) {
      await updateLastActive(sessionToken);
    }

    res.json({
      success: true,
      data: {
        id: user.id,
        email: user.email,
        username: user.username,
        avatar_url: user.avatar_url,
        bio: user.bio,
        email_verified: user.email_verified,
        website: user.website,
        location: user.location,
        // custom_fields 以 JSON 字符串存储，返回时解析为对象
        custom_fields: user.custom_fields ? JSON.parse(user.custom_fields) : null,
        // V4.7.0：邀请码授予的称号（未授予为 null）
        title: user.user_title || null,
        created_at: user.created_at,
      },
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ success: false, message: '获取用户信息失败' });
  }
});

/**
 * 更新当前登录用户资料（V2.0.0：移除手机号字段；邮箱未确权账户拒绝）。
 * 支持用户名、简介、网站、所在地与自定义字段；custom_fields 序列化为 JSON 字符串存储。
 */
router.put('/me', async (req, res) => {
  try {
    // 统一走 requireMeUser：含封禁/禁用判定
    const currentUser = await requireMeUser(req, res);
    if (!currentUser) return;
    const userId = currentUser.id;

    // V2.0.0：账户功能须邮箱确权
    if (!currentUser.email || currentUser.email_verified !== 1) {
      return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', '请先完成邮箱验证后再使用该功能');
    }

    // 资料修改为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', userId, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    const { username, bio, website, location, custom_fields } = req.body;

    // V4.17.14 安全加固：服务端校验 website 只允许 http(s) 协议。
    // 前端虽有正则校验，但 API 可被直接调用；若允许 javascript: / data: 等协议，
    // 任何把 website 渲染为 <a href> 的页面都会变成存储型 XSS。
    if (typeof website === 'string' && website.trim() !== '') {
      const trimmedWebsite = website.trim();
      if (trimmedWebsite.length > 200 || !/^https?:\/\//i.test(trimmedWebsite)) {
        return sendError(res, 400, 'INVALID_WEBSITE', '网址必须以 http:// 或 https:// 开头，且不超过 200 字符');
      }
    }

    // V4.12.0（PRD 4.4）：昵称（username）每个自然年最多修改 3 次，防止频繁改名规避追责
    const nextUsername = typeof username === 'string' ? username.trim() : '';
    const usernameChanged = nextUsername !== '' && nextUsername !== currentUser.username;
    if (usernameChanged) {
      const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
      const history = await db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM nickname_changes WHERE user_id = ? AND changed_at >= ?',
        [userId, since],
      );
      if ((history?.count ?? 0) >= 3) {
        return res.status(403).json({
          success: false,
          code: 'NICKNAME_CHANGE_LIMIT',
          message: '昵称每年最多修改 3 次，本年度修改次数已用完',
        });
      }
    }

    const updatedUser = await updateUser(userId, {
      username,
      bio,
      website,
      location,
      // V4.17.12 修复：仅在请求显式携带 custom_fields 时才更新该字段。
      // 原实现 `custom_fields ? JSON.stringify(custom_fields) : null` 会把「未传」
      // 也写成 null —— 只改昵称/简介的 PUT /me 会把用户的自定义资料项整块清空
      // （与 V4.16.1 已修的 avatar_url 被清空属同类数据丢失 bug）。
      // updateUser 对 undefined 会跳过，因此未传时保持原值。
      ...(custom_fields !== undefined
        ? { custom_fields: custom_fields ? JSON.stringify(custom_fields) : null }
        : {}),
    });

    // 昵称实际变更后留痕（用于年度次数限制）
    if (usernameChanged) {
      await db.run(
        'INSERT INTO nickname_changes (user_id, old_username, new_username, changed_at, changed_by) VALUES (?, ?, ?, ?, ?)',
        [userId, currentUser.username, updatedUser.username, new Date().toISOString(), null],
      );
    }

    res.json({
      success: true,
      data: {
        id: updatedUser.id,
        email: updatedUser.email,
        username: updatedUser.username,
        avatar_url: updatedUser.avatar_url,
        bio: updatedUser.bio,
        email_verified: updatedUser.email_verified,
        website: updatedUser.website,
        location: updatedUser.location,
        custom_fields: updatedUser.custom_fields ? JSON.parse(updatedUser.custom_fields) : null,
        // V4.7.0：资料更新响应保留称号，避免前端刷新后标签丢失
        title: updatedUser.user_title || null,
      },
    });
  } catch (error) {
    console.error('Update user error:', error);
    // V4.17.13：不直接回显 error.message（可能包含 SQLite 约束/表结构等内部信息）
    res.status(500).json({ success: false, message: '更新用户信息失败，请稍后再试' });
  }
});

/**
 * 修改当前登录用户密码（V2.0.0：邮箱未确权账户拒绝）。
 * 需提供原密码与新密码，原密码校验通过后方可更新。
 */
// V4.17.15：改密接口补速率限制。此前持有有效 JWT 者可对原密码做无限次在线爆破
// （原密码错误会走 bcrypt 比较并返回「原密码错误」，无任何节流）。
router.put(
  '/me/password',
  createRateLimiter({ max: 5, windowMs: 15 * 60_000, message: '密码修改过于频繁，请稍后再试' }),
  async (req, res) => {
  try {
    // 统一走 requireMeUser：含封禁/禁用判定
    const currentUser = await requireMeUser(req, res);
    if (!currentUser) return;
    const userId = currentUser.id;

    if (!currentUser.email || currentUser.email_verified !== 1) {
      return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', '请先完成邮箱验证后再使用该功能');
    }

    // 修改密码为高危操作，需人机验证状态（168h 内同 IP 有效）
    const denied = await ensureHumanVerified('user', userId, req);
    if (denied) {
      return res.status(denied.status).json(denied.payload);
    }

    const { oldPassword, newPassword } = req.body;

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ success: false, message: '原密码和新密码不能为空' });
    }

    await changePassword(userId, oldPassword, newPassword);

    res.json({ success: true, message: '密码修改成功' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(400).json({ success: false, message: error instanceof Error ? error.message : '密码修改失败' });
  }
});

/**
 * 上传当前用户头像（V2.0.0：邮箱未确权账户拒绝并清理临时文件）。
 * 接收 multipart 文件，保存至 backend/uploads 后立即写入用户记录；
 * 头像 URL 为 /uploads/<唯一文件名>，由 Express 静态目录对外提供。
 * V4.16.1：修复静态目录推导错误导致的 404，并在成功后删除被替换的旧头像文件。
 * @header Authorization Bearer Token
 * @body avatar 图片文件（JPG/PNG/WebP，≤5MB）
 */
router.post('/me/avatar', handleAvatarUpload, async (req, res) => {
  try {
    // 统一走 requireMeUser：含封禁/禁用判定；失败时清理 multer 已落盘的临时文件
    const currentUser = await requireMeUser(req, res);
    if (!currentUser) {
      cleanupTempFile(req);
      return;
    }
    const userId = currentUser.id;

    if (!currentUser.email || currentUser.email_verified !== 1) {
      cleanupTempFile(req);
      return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', '请先完成邮箱验证后再使用该功能');
    }

    // 头像上传为高危操作，需人机验证状态；拦截时清理 multer 已落盘临时文件
    const denied = await ensureHumanVerified('user', userId, req);
    if (denied) {
      cleanupTempFile(req);
      return res.status(denied.status).json(denied.payload);
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: '请上传图片' });
    }

    // 内容级校验：防止伪造 MIME 的非图片文件写入头像目录
    try {
      const meta = await sharp(req.file.path).metadata();
      if (!meta.format || !['jpeg', 'png', 'webp'].includes(meta.format)) {
        throw new Error('unsupported image format');
      }
    } catch {
      cleanupTempFile(req);
      return res.status(400).json({
        success: false,
        code: 'AVATAR_INVALID_IMAGE',
        message: '图片内容无法识别，请上传有效的 JPG、PNG 或 WebP 图片',
      });
    }

    const previousAvatarUrl = currentUser.avatar_url;
    const avatarUrl = `/uploads/${req.file.filename}`;
    const updatedUser = await updateAvatar(userId, avatarUrl);

    // 新头像已持久化后再清理旧文件，避免失败时丢失原头像
    removeLocalAvatarFile(previousAvatarUrl);

    res.json({
      success: true,
      data: {
        id: updatedUser.id,
        avatar_url: updatedUser.avatar_url,
      },
    });
  } catch (error) {
    cleanupTempFile(req);
    console.error('Upload avatar error:', error);
    res.status(500).json({ success: false, message: '头像上传失败，请稍后重试' });
  }
});

/**
 * 退出登录。
 * 携带 x-session-token 时删除对应会话记录，使该会话令牌立即失效。
 */
router.post('/logout', async (req, res) => {
  try {
    const sessionToken = req.headers['x-session-token'] as string;
    if (sessionToken) {
      // 退出登录使人机验证状态立即失效（再次高危操作需重新验证）
      const session = await getSession(sessionToken);
      if (session?.user_id) {
        await clearVerification('user', session.user_id);
      }
      await deleteSession(sessionToken);
    }
    res.json({ success: true, message: '退出成功' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ success: false, message: '退出失败' });
  }
});

/**
 * 获取指定用户公开资料。
 * 仅返回公开字段（用户名、头像、简介、网站、所在地、注册时间），不含邮箱等敏感信息。
 * @param id 用户 ID
 */
router.get('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const user = await getUserById(id);

    if (!user) {
      return res.status(404).json({ success: false, message: '用户不存在' });
    }

    res.json({
      success: true,
      data: {
        id: user.id,
        username: user.username || '用户',
        avatar_url: user.avatar_url,
        bio: user.bio,
        website: user.website,
        location: user.location,
        // V4.7.0：公开档案同样返回称号，供名称旁标签展示
        title: user.user_title || null,
        created_at: user.created_at,
      },
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ success: false, message: '获取用户信息失败' });
  }
});

/**
 * 获取指定用户的已审核照片列表（分页）。
 * 用于用户主页展示，仅返回已审核通过的照片。
 * @param id 用户 ID
 * @query page 页码（默认 1）
 * @query pageSize 每页数量（默认 20）
 */
router.get('/users/:id/photos', async (req, res) => {
  try {
    const { id } = req.params;
    const { page = 1, pageSize = 20 } = req.query;

    // 计算分页偏移量
    const offset = (parseInt(page as string) - 1) * parseInt(pageSize as string);

    const photos = await db.all(
      'SELECT id, title, thumbnail_path, tags, width, height, created_at FROM photos WHERE user_id = ? AND status = "approved" ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
      id,
      parseInt(pageSize as string),
      offset
    );

    const total = await db.get('SELECT COUNT(*) as count FROM photos WHERE user_id = ? AND status = "approved"', id);

    res.json({
      success: true,
      data: {
        photos: photos.map(photo => ({
          ...photo,
          // 缩略图地址转换为代理 URL，附带 photoId 供代理路由快速鉴权；tags JSON 反序列化为数组
          thumbnail_path: getProxyUrl(photo.thumbnail_path, photo.id),
          tags: photo.tags ? JSON.parse(photo.tags) : [],
        })),
        total: total?.count || 0,
      },
    });
  } catch (error) {
    console.error('Get user photos error:', error);
    res.status(500).json({ success: false, message: '获取用户照片失败' });
  }
});

/**
 * 获取用户仪表盘统计数据。
 * 包含照片总数、各状态数量、审核通过率、总浏览量、总点赞数、最近 7 天上传数。
 * @param id 用户 ID
 */
router.get('/users/:id/stats', async (req, res) => {
  try {
    const { id } = req.params;

    // 校验用户存在
    const user = await db.get('SELECT id FROM users WHERE id = ?', id);
    if (!user) {
      return res.status(404).json({ success: false, message: '用户不存在' });
    }

    // 一次性聚合各状态照片数量
    const stats = await db.get(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected
      FROM photos WHERE user_id = ?
    `, id);

    // 已审核照片的总浏览量与总点赞量
    const interactions = await db.get(`
      SELECT
        SUM(views) as total_views,
        SUM(likes) as total_likes
      FROM photos WHERE user_id = ? AND status = 'approved'
    `, id);

    // 最近 7 天上传数量
    const recentUploads = await db.get(`
      SELECT COUNT(*) as count
      FROM photos
      WHERE user_id = ? AND created_at >= datetime('now', '-7 days')
    `, id);

    const total = stats?.total || 0;
    const approved = stats?.approved || 0;
    const pending = stats?.pending || 0;
    const rejected = stats?.rejected || 0;
    // 审核通过率：已审核通过数量 / 总数量，避免除零错误
    const approvalRate = total > 0 ? Math.round((approved / total) * 100) : 0;

    res.json({
      success: true,
      data: {
        totalUploads: total,
        approved: approved,
        pending: pending,
        rejected: rejected,
        approvalRate: approvalRate,
        totalViews: interactions?.total_views || 0,
        totalLikes: interactions?.total_likes || 0,
        recentUploads: recentUploads?.count || 0,
      },
    });
  } catch (error) {
    console.error('Get user stats error:', error);
    res.status(500).json({ success: false, message: '获取用户统计失败' });
  }
});

/**
 * 获取当前登录用户的所有照片（含 pending/rejected 及驳回理由）。
 * 供用户在个人中心查看自己上传的所有照片及其审核状态。
 * @query status 可选的状态过滤：pending / approved / rejected，不传则返回全部
 */
router.get('/me/photos', async (req, res) => {
  try {
    // 统一走 requireMeUser：含封禁/禁用判定
    const meUser = await requireMeUser(req, res);
    if (!meUser) return;
    const userId = meUser.id;

    const { status } = req.query;
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 20;
    const offset = (page - 1) * pageSize;

    // 构建查询：可选状态过滤；联表带出审核员用户名（V4.1.2-beta.3：未通过记录需展示审核员编号）
    let query =
      'SELECT p.*, r.username AS reviewer_name FROM photos p ' +
      'LEFT JOIN admin_users r ON p.reviewed_by = r.id WHERE p.user_id = ?';
    const params: any[] = [userId];

    if (status && ['pending', 'approved', 'rejected'].includes(status as string)) {
      query += ' AND p.status = ?';
      params.push(status);
    }

    query += ' ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?';
    params.push(pageSize, offset);

    const photos = await db.all(query, params);

    // 计数查询
    let countQuery = 'SELECT COUNT(*) as count FROM photos WHERE user_id = ?';
    const countParams: any[] = [userId];
    if (status && ['pending', 'approved', 'rejected'].includes(status as string)) {
      countQuery += ' AND status = ?';
      countParams.push(status);
    }
    const total = await db.get(countQuery, countParams);

    res.json({
      success: true,
      data: {
        photos: photos.map((photo: any) => {
          let tags: string[] = [];
          if (photo.tags) {
            try {
              tags = JSON.parse(photo.tags);
            } catch {
              tags = photo.tags.split(' ').filter(Boolean);
            }
          }
          delete photo.altitude;
          // 不暴露审核员内部 ID，仅回传用户名（仅未通过记录需要）
          const reviewerName = photo.reviewer_name || null;
          delete photo.reviewer_name;
          delete photo.reviewed_by;
          return {
            ...photo,
            thumbnail_path: getProxyUrl(photo.thumbnail_path, photo.id),
            original_url: getProxyUrl(photo.original_url, photo.id),
            preview_url: photo.preview_url ? getProxyUrl(photo.preview_url, photo.id) : '',
            watermarked_url: photo.watermarked_url ? getProxyUrl(photo.watermarked_url, photo.id) : '',
            tags,
            rejection_reason: photo.rejection_reason || null,
            reviewer_name: photo.status === 'rejected' ? reviewerName : null,
          };
        }),
        total: total?.count || 0,
      },
    });
  } catch (error) {
    console.error('Get my photos error:', error);
    res.status(500).json({ success: false, message: '获取我的照片失败' });
  }
});

/**
 * 刷新 JWT 令牌。
 * 通过 Session Token 校验会话有效性，签发新的 JWT 并刷新会话活跃时间，
 * 实现 JWT 过期后的无感续签。
 * @body session_token 会话令牌
 * @returns 新的 JWT 与用户基础信息
 */
router.post('/refresh', async (req, res) => {
  try {
    const { session_token } = req.body;

    if (!session_token) {
      return res.status(400).json({ success: false, message: '会话令牌不能为空' });
    }

    // 校验会话是否存在且未过期
    const session = await getSession(session_token);

    if (!session) {
      return res.status(401).json({ success: false, message: '会话已过期或无效' });
    }

    let user = await getUserById(session.user_id);

    if (!user) {
      // 用户已被删除：清理孤儿会话
      await deleteSession(session_token);
      return res.status(404).json({ success: false, message: '用户不存在' });
    }

    // V4.17.13 安全修复：/refresh 补上封禁/禁用检查（与 loadAuthUser 同口径）。
    // 原实现只判用户是否存在 —— 若会话未被删除（如某些处罚路径/改密路径未清理），
    // 被封禁或禁用的用户仍可用 session_token 无限换取新 JWT。
    if (user.banned_at) {
      // L3 限时封禁到期则自愈放行；永久封禁维持 401
      const healed = await clearExpiredBan(user.id);
      if (!healed) {
        return res.status(401).json({ success: false, message: '该账号已被封禁', code: 'USER_BANNED' });
      }
      const refreshed = await getUserById(session.user_id);
      if (refreshed) user = refreshed;
    }
    if (!user.is_active) {
      return res.status(401).json({ success: false, message: '用户已被禁用', code: 'USER_DISABLED' });
    }

    // 签发新 JWT
    // V4.17.13：载荷加入 tv（token_version），与 issueLoginResult 口径一致。
    // 原实现签发的 token 缺 tv，loadAuthUser 会按 0 处理 → 用户改密后
    // token_version 已 +1，refresh 换来的新 token 反而立刻被判为已撤销。
    const token = jwt.sign(
      { userId: user.id, tv: user.token_version ?? 0 },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    // 刷新会话活跃时间，避免会话因长时间未操作而过期
    await updateLastActive(session_token);

    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          email: user.email,
          username: user.username,
          avatar_url: user.avatar_url,
          // V4.7.0：刷新会话响应同步返回称号
          title: user.user_title || null,
        },
        token,
      },
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    res.status(500).json({ success: false, message: '刷新令牌失败' });
  }
});

export default router;
