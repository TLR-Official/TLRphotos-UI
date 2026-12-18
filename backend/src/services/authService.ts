/**
 * @file 认证服务
 * @description 面向普通用户（非管理员）的认证与账户管理：邮箱注册、登录、令牌校验、
 *              资料更新、密码修改与头像更新（V2.0.0：手机号体系全面移除，邮箱为唯一账号标识）。
 *              密码采用 bcrypt 加盐哈希，会话凭证使用 JWT。
 */

import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type express from 'express';
import { db, withTransaction } from '../db';
import { createSession, deleteUserSessions } from './cookieService';
import { clearExpiredBan } from './penaltyService';
import { checkInviteCodeUsable, consumeInviteCode } from './inviteCodeService';
import type { InviteCode } from './inviteCodeService';

/**
 * 用户 JWT 签名密钥（V4.17.3 安全修复）。
 *
 * 历史实现使用 `process.env.JWT_SECRET || 'your-secret-key-change-in-production'`：
 * 该兜底字符串公开在源码中，一旦生产环境漏配 JWT_SECRET，任何人都能用它签发
 * 任意 userId 的 token 冒充他人账号。现改为**无兜底**：缺失时立即抛错，
 * 由 server.ts 启动阶段的 fail-closed 校验拦截（要求长度 ≥ 32）。
 * 这样即使有人绕过启动检查，签发/校验也会立刻失败，而不是静默使用弱密钥。
 */
function requireJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length === 0) {
    throw new Error('JWT_SECRET 未配置，拒绝签发/校验用户令牌（请设置 backend/.env 中的 JWT_SECRET）');
  }
  return secret;
}

const JWT_SECRET = requireJwtSecret();
const JWT_EXPIRES_IN = '24h';
const SALT_ROUNDS = 10;

/** 用户实体（对应 users 表结构，V2.0.0 去手机化） */
export interface User {
  id: string;
  // 邮箱为唯一账号标识；NULL 仅允许出现在过渡绑定流程中
  email: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  website: string | null;
  location: string | null;
  custom_fields: string | null;
  is_active: number;
  banned_at: string | null;
  can_upload: number;
  can_view: number;
  can_download: number;
  can_like: number;
  email_verified: number;
  // V3.2.0 邮件验证周期化：最近一次邮箱验证成功时间（NULL=从未验证）
  last_email_verified_at?: string | null;
  // V4.1.0 处罚分级与归属地：L3 限时封禁解禁时间 / 登录采集的归属省份 / 封禁管理授权
  banned_until?: string | null;
  region?: string | null;
  can_ban_manage?: number;
  // V4.17.7 令牌版本：改密 / 强制下线时 +1，使已签发的旧 JWT 立即失效
  token_version?: number;
  // V4.7.0 邀请码与称号：注册时由有效邀请码写入，未使用邀请码时为空
  invite_code_id?: string | null;
  user_title?: string | null;
  title_granted_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** 用户查询统一列集（含密码哈希，调用方不得外泄） */
const USER_COLUMNS = `id, email, password_hash, username, avatar_url, bio, website, location,
  custom_fields, is_active, banned_at, banned_until, can_upload, can_view, can_download, can_like,
  region, can_ban_manage, email_verified, last_email_verified_at, created_at, updated_at,
  invite_code_id, user_title, title_granted_at, token_version`;

/**
 * 校验邮箱格式：含 @ 且域名含点，不允许空白。
 * V2.0.0 起为全项目唯一的账号格式校验。
 */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * 按邮箱查询用户；返回 null 表示未注册。
 */
export async function findUserByEmail(email: string): Promise<User | null> {
  const user = await db.get(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`, email);
  return user ? (user as User) : null;
}

/** 登录/注册响应用户体：实体字段 + 展示用称号（V4.7.0，未获称号为 null） */
export type LoginUser = User & { title: string | null };

/** 登录结果：用户信息 + JWT + 可选的长期会话 token */
export interface LoginResult {
  user: LoginUser;
  token: string;
  session_token?: string;
}

/**
 * 注册时可携带的邀请码引用（仅传 id，称号/有效期以库内数据为准，防止客户端伪造）。
 */
export interface RegisterInviteRef {
  id: string;
}

/** 邀请码在注册事务中失效（并发抢用 / 被停用 / 已过期）时抛出 */
export class InviteCodeInvalidError extends Error {
  code = 'INVITE_CODE_INVALID';

  constructor() {
    super('邀请码无效或已失效');
    this.name = 'InviteCodeInvalidError';
  }
}

/**
 * 用户注册：邮箱唯一性校验通过后写入新用户。
 * V2.0.0：仅支持邮箱注册；注册前邮箱验证码由路由层校验，故建号即置 email_verified=1。
 * V4.7.0：可选邀请码；在 BEGIN IMMEDIATE 事务内重新校验并消费邀请码，
 *         并把邀请码 ID 与对应称号写入用户核心数据。
 * @param email 注册邮箱
 * @param password 明文密码
 * @param username 可选用户名
 * @param invite 可选邀请码引用（仅 id）
 * @returns 新建用户信息（不含密码哈希）
 */
export async function register(
  email: string,
  password: string,
  username?: string,
  invite?: RegisterInviteRef,
): Promise<User> {
  if (!isValidEmail(email)) {
    throw new Error('邮箱格式不正确');
  }

  const existingUser = await db.get('SELECT id FROM users WHERE email = ?', email);
  if (existingUser) {
    throw new Error('邮箱已被注册');
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  // 用户 ID 采用 user_ + 时间戳，保证可读性与唯一性
  const userId = `user_${Date.now()}`;
  const finalUsername = username || null;

  // 注册即完成邮箱确权：email_verified=1 且 last_email_verified_at=注册时刻（V3.2.0 周期锚点）
  const now = new Date().toISOString();

  // V4.17.4 一致性修复：改用 withTransaction 串行化。
  // 原手写 BEGIN/COMMIT 跨多个 await，与其它请求的事务交错时，
  // 本事务可能被对方的 ROLLBACK 回滚，导致「用户没建成但邀请码被消耗」。
  await withTransaction(async () => {
    let inviteId: string | null = null;
    let userTitle: string | null = null;
    let titleGrantedAt: string | null = null;

    if (invite) {
      // 事务内重新读取并校验，避免并发注册超发同一邀请码
      const row = (await db.get('SELECT * FROM invite_codes WHERE id = ?', invite.id)) as InviteCode | undefined;
      if (!row) throw new InviteCodeInvalidError();
      const usable = checkInviteCodeUsable(row);
      if (!usable.ok) throw new InviteCodeInvalidError();
      inviteId = usable.invite.id;
      userTitle = usable.invite.title;
      titleGrantedAt = now;
    }

    await db.run(
      `INSERT INTO users
        (id, email, password_hash, username, email_verified, last_email_verified_at,
         invite_code_id, user_title, title_granted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
      userId,
      email,
      passwordHash,
      finalUsername,
      now,
      inviteId,
      userTitle,
      titleGrantedAt,
      now,
      now,
    );

    if (inviteId) {
      const consumed = await consumeInviteCode(inviteId);
      if (!consumed) throw new InviteCodeInvalidError();
    }
  });

  const newUser = await getUserById(userId);
  if (!newUser) {
    throw new Error('注册失败');
  }
  return newUser;
}

/**
 * 用户登录：校验邮箱密码并签发 JWT；勾选"记住我"时额外创建长期会话。
 * @param email 登录邮箱
 * @param password 明文密码
 * @param remember 是否创建长期会话
 * @param ipAddress 客户端 IP（用于会话记录）
 * @returns 用户信息、JWT 及可选会话 token
 */
export async function login(email: string, password: string, remember?: boolean, ipAddress?: string): Promise<LoginResult> {
  const user = await verifyPasswordOnly(email, password);
  return issueLoginResult(user, remember, ipAddress);
}

/**
 * 仅校验邮箱密码（两段式登录第一步使用，不签发 JWT / 不创建会话）。
 * 用户不存在、被封禁、被禁用、密码错误分别抛出对应错误。
 * @param email 登录邮箱
 * @param password 明文密码
 * @returns 密码校验通过的用户实体
 */
/**
 * 预生成的 dummy bcrypt 哈希：用户不存在时仍执行一次 compare，消除登录时序差（V4.17.13）。
 * 与 adminService 的 DUMMY_HASH 同一做法：否则「邮箱不存在」会立即返回，
 * 而「密码错误」要等一次 bcrypt 比较（约几十~百毫秒），可被用来枚举已注册邮箱。
 */
const USER_DUMMY_HASH = bcrypt.hashSync(`dummy-${Date.now()}-${Math.random()}`, 10);

export async function verifyPasswordOnly(email: string, password: string): Promise<User> {
  const user = await findUserByEmail(email);

  if (!user) {
    // 用户不存在时也执行一次 bcrypt 比较，保持与「密码错误」路径耗时一致
    await bcrypt.compare(password, USER_DUMMY_HASH);
    throw new Error('账号或密码错误');
  }

  // V1.7.0：先判封禁再判禁用，给出明确区分提示
  // V4.1.0：L3 限时封禁（banned_until 非空）已到期则自愈清除并放行，永久封禁维持拒绝
  if (user.banned_at) {
    if (await clearExpiredBan(user.id)) {
      const healed = await findUserByEmail(email);
      if (healed) {
        return checkPasswordAndReturn(healed, password);
      }
    }
    throw new Error('该账号已被封禁');
  }
  return checkPasswordAndReturn(user, password);
}

/**
 * 禁用检查 + 密码比对（verifyPasswordOnly 的公共尾部，供自愈后复用）。
 */
async function checkPasswordAndReturn(user: User, password: string): Promise<User> {
  if (!user.is_active) {
    throw new Error('用户已被禁用');
  }

  const isPasswordValid = await bcrypt.compare(password, (user as any).password_hash);
  if (!isPasswordValid) {
    throw new Error('账号或密码错误');
  }

  return user;
}

/**
 * 签发 JWT 并按需创建长期会话（两段式登录第二步 / 注册完成复用）。
 * @param user 已完成校验的用户实体
 * @param remember 是否创建长期会话
 * @param ipAddress 客户端 IP（用于会话记录）
 */
export async function issueLoginResult(user: User, remember?: boolean, ipAddress?: string): Promise<LoginResult> {
  // V4.17.7：JWT 载荷加入 tv（token_version），用于改密/强制下线后立即作废旧令牌。
  // 有效期 24 小时不变。
  const token = jwt.sign(
    { userId: user.id, tv: user.token_version ?? 0 },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );

  // 勾选"记住我"时创建独立的长期会话 token，便于跨设备保持登录
  let session_token: string | undefined;
  if (remember && ipAddress) {
    session_token = await createSession(user.id, ipAddress);
  }

  return {
    user: {
      id: user.id,
      email: user.email || null,
      username: user.username || null,
      avatar_url: user.avatar_url || null,
      bio: user.bio || null,
      website: user.website || null,
      location: user.location || null,
      custom_fields: user.custom_fields || null,
      is_active: user.is_active,
      banned_at: user.banned_at || null,
      can_upload: user.can_upload ?? 1,
      can_view: user.can_view ?? 1,
      can_download: user.can_download ?? 1,
      can_like: user.can_like ?? 1,
      email_verified: user.email_verified ?? 0,
      // V4.7.0：邀请码授予的称号（未授予为 null），登录响应即返回以便前端立即展示
      title: user.user_title || null,
      invite_code_id: user.invite_code_id || null,
      created_at: user.created_at,
      updated_at: user.updated_at,
    },
    token,
    session_token,
  };
}

/**
 * 校验 JWT 签名与有效期
 * @param token JWT 字符串
 * @returns 有效返回 { userId }，无效返回 null
 */
export function verifyToken(token: string): { userId: string } | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    return decoded;
  } catch {
    return null;
  }
}

/**
 * 按 ID 查询用户完整资料
 * @param userId 用户 ID
 * @returns 用户信息；不存在返回 null
 */
export async function getUserById(userId: string): Promise<User | null> {
  const user = await db.get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, userId);
  return user ? (user as User) : null;
}

/**
 * 认证错误信息（V1.7.0 新增）。
 * 用于 loadAuthUser 返回的 error 字段，供路由决定如何响应。
 */
export interface AuthError {
  code: string;
  message: string;
  status: number;
}

/**
 * 加载当前请求的认证用户（含封禁状态与功能权限）。
 * V1.7.0 新增：替代内联 jwt.verify，统一在认证流程查库检查 banned_at/is_active，
 * 实现封禁后现有 JWT 立即失效（任何需鉴权操作都返回 401）。
 *
 * - 无 token / token 无效 → { user: null, error: null }（匿名，公开路由放行）
 * - token 有效但 banned_at 非空 → { user: null, error: USER_BANNED }（强制下线）
 * - token 有效但 !is_active 且未封禁 → { user: null, error: USER_DISABLED }
 * - 正常 → { user, error: null }
 *
 * @param req Express 请求（读取 Authorization 头）
 * @returns { user, error }：user 含权限字段，error 为认证失败信息
 */
export async function loadAuthUser(req: express.Request): Promise<{ user: User | null; error: AuthError | null }> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { user: null, error: null };
  }
  const token = authHeader.substring(7);
  let userId: string;
  let tokenVersion: number;
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string; tv?: number };
    userId = decoded.userId;
    // 存量 JWT 无 tv 字段，按 0 处理以保持兼容
    tokenVersion = typeof decoded.tv === 'number' ? decoded.tv : 0;
  } catch {
    return { user: null, error: null };
  }

  const user = await getUserById(userId);
  if (!user) {
    return { user: null, error: null };
  }
  // V4.17.7：令牌版本校验 —— 改密 / 强制下线会使 users.token_version +1，
  // 使已签发的旧 JWT 立即失效（此前 JWT 无状态，被盗令牌在 24h 内始终可用）。
  if ((user.token_version ?? 0) !== tokenVersion) {
    return { user: null, error: { code: 'TOKEN_REVOKED', message: '登录状态已失效，请重新登录', status: 401 } };
  }
  // V4.1.0：L3 限时封禁（banned_until 非空）已到期则自愈清除并放行，永久封禁维持 401
  if (user.banned_at) {
    if (await clearExpiredBan(user.id)) {
      const healed = await getUserById(userId);
      if (healed) {
        if (!healed.is_active) {
          return { user: null, error: { code: 'USER_DISABLED', message: '用户已被禁用', status: 401 } };
        }
        return { user: healed, error: null };
      }
    }
    return { user: null, error: { code: 'USER_BANNED', message: '该账号已被封禁', status: 401 } };
  }
  if (!user.is_active) {
    return { user: null, error: { code: 'USER_DISABLED', message: '用户已被禁用', status: 401 } };
  }
  return { user, error: null };
}

/**
 * 更新用户资料（不含密码与邮箱）
 * V4.16.1：改为按传入字段增量更新。此前整行 UPDATE 会把未传字段（尤其 avatar_url）
 * 一律写为 NULL，导致「保存资料」或「仅更新头像」时头像/资料被互相清空。
 * @param userId 用户 ID
 * @param data 待更新字段集合（仅更新显式传入且不为 undefined 的字段）
 * @returns 更新后的用户信息
 */
export async function updateUser(userId: string, data: Partial<User>): Promise<User> {
  const assignable = ['username', 'avatar_url', 'bio', 'website', 'location', 'custom_fields'] as const;
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const field of assignable) {
    const value = data[field];
    if (value === undefined) continue;
    // 空字符串统一落为 NULL，保持既有「清空字段」语义
    const normalized = typeof value === 'string' && value.trim() === '' ? null : value;
    setClauses.push(`${field} = ?`);
    params.push(normalized);
  }

  if (setClauses.length > 0) {
    setClauses.push('updated_at = ?');
    params.push(new Date().toISOString(), userId);
    await db.run(`UPDATE users SET ${setClauses.join(', ')} WHERE id = ?`, params);
  }

  const updatedUser = await getUserById(userId);
  if (!updatedUser) {
    throw new Error('用户不存在');
  }
  return updatedUser;
}

/**
 * 标记用户邮箱已确权（登录验证码校验成功后调用）。
 * V3.2.0：同时刷新 last_email_verified_at，作为周期性验证的时间锚点。
 */
export async function markEmailVerified(userId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.run(
    'UPDATE users SET email_verified = 1, last_email_verified_at = ?, updated_at = ? WHERE id = ?',
    [now, now, userId]
  );
}

/**
 * 绑定（更换）用户邮箱并保持已确权状态。
 * 调用前路由层必须已完成新邮箱的验证码校验。
 */
export async function bindUserEmail(userId: string, email: string): Promise<void> {
  const now = new Date().toISOString();
  await db.run(
    'UPDATE users SET email = ?, email_verified = 1, last_email_verified_at = ?, updated_at = ? WHERE id = ?',
    [email, now, now, userId]
  );
}

/**
 * 修改密码：校验原密码后写入新哈希
 * @param userId 用户 ID
 * @param oldPassword 原密码
 * @param newPassword 新密码（长度 ≥ 6）
 */
export async function changePassword(userId: string, oldPassword: string, newPassword: string): Promise<void> {
  const user = await db.get('SELECT password_hash FROM users WHERE id = ?', userId);

  if (!user) {
    throw new Error('用户不存在');
  }

  const isPasswordValid = await bcrypt.compare(oldPassword, user.password_hash);
  if (!isPasswordValid) {
    throw new Error('原密码错误');
  }

  if (newPassword.length < 6) {
    throw new Error('新密码长度至少为6位');
  }

  const newPasswordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

  // V4.17.7：改密时 token_version +1，使所有已签发的旧 JWT 立即失效。
  // 与管理员侧（adminService 改密 tv+1）口径一致，补齐用户侧长期缺失的能力。
  await db.run(
    'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE id = ?',
    newPasswordHash,
    new Date().toISOString(),
    userId
  );

  // V4.17.3 安全修复：改密后撤销该用户的全部长期会话（「记住我」token）。
  //
  // 历史缺口：改密只更新 password_hash，不清理 cookie 表。若攻击者已窃取
  // session_token（有效期 30 天、7 天滑续），受害者「修改密码 + 退出登录」
  // 之后攻击者仍可用 POST /auth/refresh 无限换取新 JWT，账号长期处于
  // 双方并存状态，改密这一安全动作形同虚设。
  // 注意：JWT 本身无状态，最长 24h 内仍有效（彻底解决需 users.token_version，
  // 属后续独立迁移）；此处先堵住可无限续期的会话通道。
  await deleteUserSessions(userId);
}

/**
 * 更新用户头像 URL
 * @param userId 用户 ID
 * @param avatarUrl 头像可访问 URL
 * @returns 更新后的用户信息
 */
export async function updateAvatar(userId: string, avatarUrl: string): Promise<User> {
  await db.run(
    'UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?',
    avatarUrl,
    new Date().toISOString(),
    userId
  );

  const updatedUser = await getUserById(userId);
  if (!updatedUser) {
    throw new Error('用户不存在');
  }
  return updatedUser;
}
