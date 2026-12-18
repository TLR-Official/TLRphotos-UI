/**
 * @file 管理后台路由集成测试
 * @description 测试管理员认证、权限控制、照片审核工作流等核心管理功能
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';

let app: express.Application;
/** 不注入测试绕过令牌的裸应用：用于验证 Turnstile 强制校验 */
let rawApp: express.Application;
let superAdminToken: string;
let zoneAuditorToken: string;
/** V4.17.3：论坛版主（forum_moderator）token，用于越权回归测试 */
let forumModeratorToken: string;

beforeAll(async () => {
  // V1.5.1：测试库隔离，避免 admin_users/测试照片写进生产 database.db
  const testDbPath = path.join(__dirname, '../../data/test-admin-database.db');
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  process.env.DB_PATH = testDbPath;

  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
  // V1.13.0：管理员 JWT 密钥要求 trim 后 ≥32 字符，无硬编码回退
  process.env.ADMIN_JWT_SECRET = 'test-admin-jwt-secret-0123456789abcdef';
  // 配置 Turnstile 使「令牌缺失」准确命中本地 403 分支（不发起外网校验）
  process.env.TURNSTILE_SECRET = 'test-turnstile-secret';
  process.env.TURNSTILE_HOSTNAMES = 'localhost,127.0.0.1';

  const dbModule = await import('../../src/db');
  await dbModule.initDb();

  // 创建测试用管理员账户
  const bcrypt = (await import('bcrypt')).default;
  const superAdminId = 'test-super-admin';
  const superAdminHash = await bcrypt.hash('Admin123456', 10);

  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'super', NULL, 1, 0, 0, datetime('now'), datetime('now'))`,
    superAdminId, 'superadmin', superAdminHash, '超级管理员'
  );

  const zoneAuditorId = 'test-zone-auditor';
  const zoneAuditorHash = await bcrypt.hash('Auditor123456', 10);
  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'zone_auditor', 'landscape', 1, 0, 0, datetime('now'), datetime('now'))`,
    zoneAuditorId, 'zoneauditor', zoneAuditorHash, '分区审核员'
  );

  // V1.13.0：专用账号 —— 失败锁定（lockuser）、改密（pwuser）、强制改密门（mustuser）
  const lockUserHash = await bcrypt.hash('LockPass12345', 10);
  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'zone_auditor', 'landscape', 1, 0, 0, datetime('now'), datetime('now'))`,
    'test-lock-user', 'lockuser', lockUserHash, '锁定测试员'
  );

  const pwUserHash = await bcrypt.hash('PwPass123456', 10);
  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'zone_auditor', 'landscape', 1, 0, 0, datetime('now'), datetime('now'))`,
    'test-pw-user', 'pwuser', pwUserHash, '改密测试员'
  );

  const mustUserHash = await bcrypt.hash('MustPass12345', 10);
  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'zone_auditor', 'landscape', 1, 1, 0, datetime('now'), datetime('now'))`,
    'test-must-user', 'mustuser', mustUserHash, '强制改密测试员'
  );

  // V4.17.3：低权限角色账号，用于验证照片审核链路端点的角色门
  // （forum_moderator 按设计只能管论坛，不得召回/确认热门/改派照片或裁定申诉）
  const forumModHash = await bcrypt.hash('ForumMod12345', 10);
  await dbModule.db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'forum_moderator', NULL, 1, 0, 0, datetime('now'), datetime('now'))`,
    'test-forum-mod', 'forummod', forumModHash, '论坛版主'
  );

  const adminRoutes = (await import('../../src/routes/admin')).default;
  app = express();
  app.use(express.json());
  // V1.8.0：测试环境人机验证绕过 —— 为请求体注入 tokens 参数，
  // isTestBypass 仅在 NODE_ENV=test 且与 TEST_BYPASS_TOKEN 完全匹配时放行
  process.env.TEST_BYPASS_TOKEN = 'test-verification-bypass';
  app.use((req, _res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    req.body.tokens = 'test-verification-bypass';
    next();
  });
  app.use('/api/admin', adminRoutes);

  // 裸应用：不注入 tokens，登录必须携带有效 Turnstile 令牌
  rawApp = express();
  rawApp.use(express.json());
  rawApp.use('/api/admin', adminRoutes);

  // V2.0.0：超管单阶段登录（密码 + Turnstile 通过即签发 JWT）
  const superLogin = await request(app)
    .post('/api/admin/login')
    .send({ username: 'superadmin', password: 'Admin123456' });
  expect(superLogin.status).toBe(200);
  superAdminToken = superLogin.body.token as string;

  const zoneLogin = await request(app)
    .post('/api/admin/login')
    .send({ username: 'zoneauditor', password: 'Auditor123456' });
  zoneAuditorToken = zoneLogin.body.token || '';

  // V4.17.3：低权限角色 token（论坛版主）
  const forumModLogin = await request(app)
    .post('/api/admin/login')
    .send({ username: 'forummod', password: 'ForumMod12345' });
  forumModeratorToken = forumModLogin.body.token || '';
});

describe('POST /api/admin/login', () => {
  it('应成功登录超级管理员', async () => {
    expect(superAdminToken).toBeTruthy();
  });

  it('应成功登录分区审核员', async () => {
    expect(zoneAuditorToken).toBeTruthy();
  });

  it('应拒绝错误密码', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: 'superadmin', password: 'WrongPassword' });

    expect(res.body.success).toBe(false);
  });

  it('应拒绝不存在的管理员', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: 'nonexistent', password: 'password' });

    expect(res.body.success).toBe(false);
  });

  it('应拒绝缺少用户名', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ password: 'password' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/admin/photos/pending 权限控制', () => {
  it('应在无 token 时返回 401', async () => {
    const res = await request(app).get('/api/admin/photos/pending');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('应在 token 无效时返回 401', async () => {
    const res = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', 'Bearer invalid-token');

    expect(res.status).toBe(401);
  });

  it('超级管理员应能查看待审核照片', async () => {
    const res = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('分区审核员应能查看待审核照片', async () => {
    const res = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${zoneAuditorToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('GET /api/admin/photos/:id 权限控制', () => {
  it('应在无 token 时返回 401', async () => {
    const res = await request(app).get('/api/admin/photos/000001');

    expect(res.status).toBe(401);
  });

  it('应在照片不存在时返回 404', async () => {
    const res = await request(app)
      .get('/api/admin/photos/nonexistent-id')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/admin/users 权限控制', () => {
  it('超级管理员应能查看用户列表', async () => {
    const res = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('分区审核员不应能查看用户列表', async () => {
    const res = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${zoneAuditorToken}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });
});

describe('DELETE /api/admin/users/:id 释放唯一键', () => {
  it('删除后应可用相同用户名与邮箱重新创建账号', async () => {
    const dbModule = await import('../../src/db');
    const bcrypt = (await import('bcrypt')).default;
    const targetId = 'test-delete-admin';
    const hash = await bcrypt.hash('Delete123456', 10);

    await dbModule.db.run(
      `INSERT OR REPLACE INTO admin_users (id, username, password_hash, email, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'zone_auditor', 'landscape', 1, 0, 0, datetime('now'), datetime('now'))`,
      targetId, 'reusable_admin', hash, 'reusable@example.com', '可复用测试员'
    );

    const del = await request(app)
      .delete(`/api/admin/users/${targetId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(del.status).toBe(200);
    expect(del.body.success).toBe(true);

    // 审计行保留，但用户名追加墓碑后缀、邮箱置空
    const tomb = await dbModule.db.get<{ username: string; email: string | null; is_active: number }>(
      'SELECT username, email, is_active FROM admin_users WHERE id = ?',
      [targetId]
    );
    expect(tomb?.username).toContain('#deleted#');
    expect(tomb?.email).toBeNull();
    expect(tomb?.is_active).toBe(0);

    const create = await request(app)
      .post('/api/admin/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        username: 'reusable_admin',
        password: 'Reuse123456',
        email: 'reusable@example.com',
        role: 'zone_auditor',
        zone: 'landscape',
      });

    expect(create.status).toBe(201);
    expect(create.body.success).toBe(true);
  });
});

describe('PATCH /api/admin/photos/:id 审核信息更新', () => {
  const photoId = 'test-meta-photo';

  beforeEach(async () => {
    const dbModule = await import('../../src/db');
    await dbModule.db.run(
      `INSERT OR REPLACE INTO photos
        (id, title, thumbnail_path, original_url, category, status, registration_number, aircraft_type, airline, location)
       VALUES (?, ?, ?, ?, 'aviation', 'pending', 'B-1234', 'Boeing 777-300ER', 'Air China', '上海市浦东新区')`,
      photoId, '测试审核信息', 'https://example.com/t.webp', 'https://example.com/o.jpg'
    );
  });

  it('应在无 token 时返回 401', async () => {
    const res = await request(app).patch(`/api/admin/photos/${photoId}`).send({ location: '北京' });
    expect(res.status).toBe(401);
  });

  it('应将注册号写为 N/A 并清空自动识别的机型与航司', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ registration_number: 'n/a' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const dbModule = await import('../../src/db');
    const row = await dbModule.db.get<{ registration_number: string; aircraft_type: string | null; airline: string | null }>(
      'SELECT registration_number, aircraft_type, airline FROM photos WHERE id = ?',
      [photoId]
    );
    expect(row?.registration_number).toBe('N/A');
    expect(row?.aircraft_type).toBeNull();
    expect(row?.airline).toBeNull();
  });

  it('应接受合法注册号并转大写', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ registration_number: 'b-5678' });

    expect(res.status).toBe(200);
    expect(res.body.data.registration_number).toBe('B-5678');
  });

  it('应拒绝非法注册号', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ registration_number: 'AB/' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_REGISTRATION');
  });

  it('应拒绝超过 200 字符的拍摄地点', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ location: '地'.repeat(201) });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_LOCATION');
  });

  it('应写入地点与经纬度', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ location: '上海市浦东新区', latitude: 31.230416, longitude: 121.473701 });

    expect(res.status).toBe(200);
    const dbModule = await import('../../src/db');
    const row = await dbModule.db.get<{ location: string; latitude: number; longitude: number }>(
      'SELECT location, latitude, longitude FROM photos WHERE id = ?',
      [photoId]
    );
    expect(row?.location).toBe('上海市浦东新区');
    expect(row?.latitude).toBeCloseTo(31.230416, 6);
    expect(row?.longitude).toBeCloseTo(121.473701, 6);
  });

  it('应拒绝越界经纬度', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ latitude: 91, longitude: 121 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_COORDINATES');
  });

  it('应拒绝经纬度缺一', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ latitude: 31.2 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_COORDINATES');
  });

  it('分区审核员不得修改其他分区照片', async () => {
    const res = await request(app)
      .patch(`/api/admin/photos/${photoId}`)
      .set('Authorization', `Bearer ${zoneAuditorToken}`)
      .send({ location: '杭州' });

    expect(res.status).toBe(403);
  });
});

describe('GET /api/admin/logs', () => {
  it('超级管理员应能查看操作日志', async () => {
    const res = await request(app)
      .get('/api/admin/logs')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('分区审核员不应能查看操作日志', async () => {
    const res = await request(app)
      .get('/api/admin/logs')
      .set('Authorization', `Bearer ${zoneAuditorToken}`);

    expect(res.status).toBe(403);
  });
});

// ============================================================================
// V1.5.0 仪表盘数据一致性 + 上传强制登录 + 健康检查
// 覆盖：zone 过滤、total 运算符优先级修复、health 接口、上传接口 401
// ============================================================================

describe('V1.5.0 仪表盘数据与上传强制登录', () => {
  it('GET /api/admin/stats zone_auditor 仅返回本 zone 统计 + zoneName', async () => {
    const res = await request(app)
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${zoneAuditorToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('zoneName');
    // zoneAuditorToken 的 zone 是 'landscape'，所以 zoneName 应为 'landscape'
    expect(res.body.data.zoneName).toBe('landscape');
  });

  it('GET /api/admin/photos/stats total = pending + approved + rejected（无运算符优先级 bug）', async () => {
    const res = await request(app)
      .get('/api/admin/photos/stats')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    const { total, pending, approved, rejected } = res.body.data;
    expect(total).toBe(pending + approved + rejected);
  });

  it('GET /api/admin/dashboard/healthy 无异常时返回 healthy=true', async () => {
    const res = await request(app)
      .get('/api/admin/dashboard/health')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('healthy');
    expect(res.body.data).toHaveProperty('issues');
    expect(Array.isArray(res.body.data.issues)).toBe(true);
  });

  it('GET /api/admin/dashboard/health 检测到匿名照片时返回 issues', async () => {
    // 插入一条 user_id IS NULL 照片触发告警
    const { db } = await import('../../src/db');
    await db.run(
      `INSERT OR REPLACE INTO photos (id, title, thumbnail_path, original_url, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
      'test-anon-detector', '测试匿名照片', '', '', new Date().toISOString()
    );

    const res = await request(app)
      .get('/api/admin/dashboard/health')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.healthy).toBe(false);
    expect(res.body.data.issues.some((i: string) => i.includes('匿名照片'))).toBe(true);

    // 清理测试数据
    await db.run('DELETE FROM photos WHERE id = ?', 'test-anon-detector');
  });
});

// ============================================================================
// V1.13.0 管理后台登录安全加固
// 覆盖：Turnstile 强制、严格入参、失败锁定、改密旧 JWT 失效、强制改密门
// ============================================================================

describe('V1.13.0 登录 Turnstile 强制校验', () => {
  it('未携带 turnstile_token 且无测试绕过令牌时返回 403', async () => {
    const res = await request(rawApp)
      .post('/api/admin/login')
      .send({ username: 'superadmin', password: 'Admin123456' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('HUMAN_VERIFICATION_FAILED');
  });
});

describe('V1.13.0 登录入参严格校验', () => {
  it('应拒绝非字符串用户名', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: 12345, password: 'password' });

    expect(res.status).toBe(400);
  });

  it('应拒绝超过 64 字符的用户名', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: 'a'.repeat(65), password: 'password' });

    expect(res.status).toBe(400);
  });

  it('应拒绝超过 128 字符的密码', async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: 'superadmin', password: 'a'.repeat(129) });

    expect(res.status).toBe(400);
  });
});

describe('V1.13.0 登录失败锁定（5 次失败锁定 15 分钟）', () => {
  it('连续 5 次失败后锁定，锁定期内正确密码也无法登录', async () => {
    // 前 4 次错误口令：普通 401
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post('/api/admin/login')
        .send({ username: 'lockuser', password: `WrongPass${i}` });
      expect(res.status).toBe(401);
    }

    // 第 5 次失败触发锁定
    const fifth = await request(app)
      .post('/api/admin/login')
      .send({ username: 'lockuser', password: 'WrongPass4' });
    expect(fifth.status).toBe(403);
    expect(fifth.body.code).toBe('ADMIN_LOGIN_LOCKED');
    expect(fifth.body.data.retry_after_seconds).toBeGreaterThan(0);

    // 锁定期内即使口令正确也被锁定门拦截
    const locked = await request(app)
      .post('/api/admin/login')
      .send({ username: 'lockuser', password: 'LockPass12345' });
    expect(locked.status).toBe(403);
    expect(locked.body.code).toBe('ADMIN_LOGIN_LOCKED');
  });
});

describe('V1.13.0 修改密码后旧 JWT 立即失效', () => {
  it('改密成功返回新 JWT，旧 JWT 401、新 JWT 正常', async () => {
    const login = await request(app)
      .post('/api/admin/login')
      .send({ username: 'pwuser', password: 'PwPass123456' });
    expect(login.status).toBe(200);
    const oldToken = login.body.token as string;

    const changed = await request(app)
      .post('/api/admin/me/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({
        current_password: 'PwPass123456',
        new_password: 'NewStrongPass456',
        confirm_password: 'NewStrongPass456',
      });
    expect(changed.status).toBe(200);
    expect(typeof changed.body.token).toBe('string');
    const newToken = changed.body.token as string;
    expect(newToken).not.toBe(oldToken);

    // 旧 token 因 tv 不匹配立即失效
    const withOld = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(withOld.status).toBe(401);

    // 新 token 携带最新 tv，鉴权正常
    const withNew = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${newToken}`);
    expect(withNew.status).toBe(200);
  });

  it('当前密码错误时拒绝改密', async () => {
    const res = await request(app)
      .post('/api/admin/me/password')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        current_password: 'IncorrectCurrent',
        new_password: 'AnotherStrong789',
        confirm_password: 'AnotherStrong789',
      });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('两次新密码不一致时拒绝改密', async () => {
    const res = await request(app)
      .post('/api/admin/me/password')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        current_password: 'Admin123456',
        new_password: 'AnotherStrong789',
        confirm_password: 'MismatchedStrong789',
      });
    expect(res.status).toBe(400);
  });

  it('新密码不足 12 位时拒绝改密', async () => {
    const res = await request(app)
      .post('/api/admin/me/password')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        current_password: 'Admin123456',
        new_password: 'short123',
        confirm_password: 'short123',
      });
    expect(res.status).toBe(400);
  });
});

describe('V1.13.0 强制改密门（PASSWORD_CHANGE_REQUIRED）', () => {
  it('must_change_password=1 时仅允许 GET /me 与 POST /me/password', async () => {
    const login = await request(app)
      .post('/api/admin/login')
      .send({ username: 'mustuser', password: 'MustPass12345' });
    expect(login.status).toBe(200);
    expect(login.body.admin.must_change_password).toBe(1);
    const token = login.body.token as string;

    // 允许：查询自身信息
    const me = await request(app)
      .get('/api/admin/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);

    // 拦截：其他业务接口
    const blocked = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    // 改密成功：强制状态解除，新 JWT 可访问业务接口
    const changed = await request(app)
      .post('/api/admin/me/password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        current_password: 'MustPass12345',
        new_password: 'MustNewPass7890',
        confirm_password: 'MustNewPass7890',
      });
    expect(changed.status).toBe(200);

    const unlocked = await request(app)
      .get('/api/admin/photos/pending')
      .set('Authorization', `Bearer ${changed.body.token}`);
    expect(unlocked.status).toBe(200);
  });
});

// ============================================================================
// V2.0.0 超管代改用户邮箱 PUT /users/:id/email
// 旧超管短信第二因素（/login/sms/*、ADMIN_SMS_REQUIRED）已随手机验证码体系物理删除
// ============================================================================

describe('V2.0.0 PUT /api/admin/users/:id/email', () => {
  let targetUserId: string;
  let otherUserId: string;

  beforeAll(async () => {
    const { db } = await import('../../src/db');
    targetUserId = 'test-email-target';
    otherUserId = 'test-email-other';
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO users (id, email, username, password_hash, email_verified, can_upload, can_view, can_download, can_like, created_at, updated_at)
       VALUES (?, ?, ?, 'x', 1, 1, 1, 1, 1, ?, ?)`,
      targetUserId, 'target@example.com', 'targetuser', now, now
    );
    await db.run(
      `INSERT INTO users (id, email, username, password_hash, email_verified, can_upload, can_view, can_download, can_like, created_at, updated_at)
       VALUES (?, ?, ?, 'x', 1, 1, 1, 1, 1, ?, ?)`,
      otherUserId, 'other@example.com', 'otheruser', now, now
    );
  });

  it('未携带 token 时返回 401', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/email`)
      .send({ email: 'new@example.com' });
    expect(res.status).toBe(401);
  });

  it('分区审核员（非 super）调用返回 403', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/email`)
      .set('Authorization', `Bearer ${zoneAuditorToken}`)
      .send({ email: 'new@example.com' });
    expect(res.status).toBe(403);
  });

  it('非法邮箱格式返回 400', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/email`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('目标用户不存在时返回 404', async () => {
    const res = await request(app)
      .put('/api/admin/users/no-such-user/email')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ email: 'new@example.com' });
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('邮箱已被其他账号绑定时返回 409 ALREADY_REGISTERED', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/email`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ email: 'other@example.com' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_REGISTERED');
  });

  it('成功更新后 email 变更且 email_verified 置 0', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/email`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ email: 'fresh@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe('fresh@example.com');
    expect(res.body.data.email_verified).toBe(0);

    const { db } = await import('../../src/db');
    const row = await db.get<{ email: string; email_verified: number }>(
      'SELECT email, email_verified FROM users WHERE id = ?',
      targetUserId
    );
    expect(row?.email).toBe('fresh@example.com');
    expect(row?.email_verified).toBe(0);
  });

  it('邮箱与当前一致时幂等返回，不改动验证状态', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${otherUserId}/email`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ email: 'other@example.com' });
    expect(res.status).toBe(200);

    const { db } = await import('../../src/db');
    const row = await db.get<{ email_verified: number }>(
      'SELECT email_verified FROM users WHERE id = ?',
      otherUserId
    );
    expect(row?.email_verified).toBe(1);
  });
});

describe('V4.12.0 热门时效 / 审核端删除 / 强制改昵称', () => {
  const hotPhotoId = 'test-hot-photo';
  const approvedPhotoId = 'test-approved-photo';
  const pendingPhotoId = 'test-pending-delete-photo';
  const targetUserId = 'test-rename-user';

  beforeEach(async () => {
    const { db } = await import('../../src/db');
    await db.run(
      `INSERT OR REPLACE INTO photos (id, title, thumbnail_path, original_url, category, status, is_hot, is_hot_confirmed)
       VALUES (?, ?, ?, ?, 'aviation', 'approved', 1, 0)`,
      hotPhotoId, '热门时效测试', 'https://example.com/t.webp', 'https://example.com/o.jpg'
    );
    await db.run(
      `INSERT OR REPLACE INTO photos (id, title, thumbnail_path, original_url, category, status)
       VALUES (?, ?, ?, ?, 'aviation', 'approved')`,
      approvedPhotoId, '可删除作品', 'https://example.com/t2.webp', 'https://example.com/o2.jpg'
    );
    await db.run(
      `INSERT OR REPLACE INTO photos (id, title, thumbnail_path, original_url, category, status)
       VALUES (?, ?, ?, ?, 'aviation', 'pending')`,
      pendingPhotoId, '未过审作品', 'https://example.com/t3.webp', 'https://example.com/o3.jpg'
    );
    await db.run(
      `INSERT OR REPLACE INTO users (id, email, password_hash, username)
       VALUES (?, ?, 'hash', ?)`,
      targetUserId, 'rename@example.com', 'old-name'
    );
  });

  it('确认热门时写入 10 天到期时间', async () => {
    const res = await request(app)
      .put(`/api/admin/photos/${hotPhotoId}/hot`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ days: 10 });
    expect(res.status).toBe(200);
    expect(res.body.data.is_hot_confirmed).toBe(1);

    const { db } = await import('../../src/db');
    const row = await db.get<{ is_hot_confirmed: number; hot_expires_at: string }>(
      'SELECT is_hot_confirmed, hot_expires_at FROM photos WHERE id = ?',
      hotPhotoId
    );
    expect(row?.is_hot_confirmed).toBe(1);
    const expires = Date.parse(row!.hot_expires_at);
    const expected = Date.now() + 10 * 24 * 60 * 60 * 1000;
    expect(Math.abs(expires - expected)).toBeLessThan(60 * 1000);
  });

  it('热门时长不在白名单时按默认 30 天处理', async () => {
    const res = await request(app)
      .put(`/api/admin/photos/${hotPhotoId}/hot`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ days: 999 });
    expect(res.status).toBe(200);
    const { db } = await import('../../src/db');
    const row = await db.get<{ hot_expires_at: string }>(
      'SELECT hot_expires_at FROM photos WHERE id = ?',
      hotPhotoId
    );
    const days = (Date.parse(row!.hot_expires_at) - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it('到期热门由作业自动取消标识', async () => {
    const { db } = await import('../../src/db');
    await db.run('UPDATE photos SET is_hot_confirmed = 1, hot_expires_at = ? WHERE id = ?', [
      new Date(Date.now() - 60 * 1000).toISOString(),
      hotPhotoId,
    ]);
    const { expireHotPhotos } = await import('../../src/services/hotExpiryService');
    const count = await expireHotPhotos(db);
    expect(count).toBeGreaterThanOrEqual(1);

    const row = await db.get<{ is_hot_confirmed: number; hot_expires_at: string | null }>(
      'SELECT is_hot_confirmed, hot_expires_at FROM photos WHERE id = ?',
      hotPhotoId
    );
    expect(row?.is_hot_confirmed).toBe(0);
    expect(row?.hot_expires_at).toBeNull();
  });

  it('未过审作品也可被审核端删除（V4.15.0 Q10）', async () => {
    const res = await request(app)
      .delete(`/api/admin/photos/${pendingPhotoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(res.status).toBe(200);

    const { db } = await import('../../src/db');
    const row = await db.get('SELECT id FROM photos WHERE id = ?', [pendingPhotoId]);
    expect(row).toBeUndefined();
  });

  it('已过审作品可被审核端删除', async () => {
    const res = await request(app)
      .delete(`/api/admin/photos/${approvedPhotoId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(res.status).toBe(200);

    const { db } = await import('../../src/db');
    const row = await db.get('SELECT id FROM photos WHERE id = ?', [approvedPhotoId]);
    expect(row).toBeUndefined();
  });

  it('分区审核员不可删除非本分区作品', async () => {
    const res = await request(app)
      .delete(`/api/admin/photos/${approvedPhotoId}`)
      .set('Authorization', `Bearer ${zoneAuditorToken}`);
    expect(res.status).toBe(403);
  });

  it('超管可强制修改用户昵称并留痕', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/username`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ username: 'new-name' });
    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('new-name');

    const { db } = await import('../../src/db');
    const user = await db.get<{ username: string }>('SELECT username FROM users WHERE id = ?', [targetUserId]);
    expect(user?.username).toBe('new-name');
    const change = await db.get<{ changed_by: string }>(
      'SELECT changed_by FROM nickname_changes WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      [targetUserId]
    );
    expect(change?.changed_by).toBe('superadmin');
  });

  it('非超管不可强制修改昵称', async () => {
    const res = await request(app)
      .put(`/api/admin/users/${targetUserId}/username`)
      .set('Authorization', `Bearer ${zoneAuditorToken}`)
      .send({ username: 'hacked' });
    expect(res.status).toBe(403);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.3 安全修复：照片审核链路端点的角色门
// ═══════════════════════════════════════════════════════════════════════════
describe('照片审核端点角色校验（V4.17.3）', () => {
  /**
   * 历史缺陷：`/photos/:id/recall`、`/photos/:id/hot`、`/photos/:id/assign`、
   * `/appeals/:id/decide` 四端点只挂 adminAuthMiddleware（仅校验「是个活着的管理员」），
   * 未做角色判断。forum_moderator / news_editor 等低权限角色因此可以召回任意照片、
   * 把任意照片标为热门、改派审核员，甚至裁定申诉（把被拒照片改回 approved 并处分审核员）。
   */
  it('forum_moderator 召回照片应 403', async () => {
    const res = await request(app)
      .put('/api/admin/photos/any-photo/recall')
      .set('Authorization', `Bearer ${forumModeratorToken}`)
      .send({ reason: '越权尝试' });
    expect(res.status).toBe(403);
  });

  it('forum_moderator 确认热门应 403', async () => {
    const res = await request(app)
      .put('/api/admin/photos/any-photo/hot')
      .set('Authorization', `Bearer ${forumModeratorToken}`)
      .send({ days: 30 });
    expect(res.status).toBe(403);
  });

  it('forum_moderator 改派审核员应 403', async () => {
    const res = await request(app)
      .put('/api/admin/photos/any-photo/assign')
      .set('Authorization', `Bearer ${forumModeratorToken}`)
      .send({ admin_id: 'test-zone-auditor' });
    expect(res.status).toBe(403);
  });

  it('forum_moderator 裁定申诉应 403', async () => {
    const res = await request(app)
      .put('/api/admin/appeals/any-appeal/decide')
      .set('Authorization', `Bearer ${forumModeratorToken}`)
      .send({ decision: 'approve', response: '越权尝试' });
    expect(res.status).toBe(403);
  });

  it('照片审核角色（zone_auditor）应通过角色门，进入业务校验而非 403', async () => {
    // 使用不存在的照片 ID：应返回 404 而非 403，证明已越过角色门
    const res = await request(app)
      .put('/api/admin/photos/nonexistent-photo/recall')
      .set('Authorization', `Bearer ${zoneAuditorToken}`)
      .send({ reason: '角色门通过验证' });
    expect(res.status).not.toBe(403);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.10 安全修复：用户列表禁止返回 password_hash 等敏感字段
// ═══════════════════════════════════════════════════════════════════════════
describe('用户列表字段白名单（V4.17.10）', () => {
  it('GET /api/admin/users/list 不得把 password_hash 等敏感列返回浏览器', async () => {
    const dbModule = await import('../../src/db');
    await dbModule.db.run(
      `INSERT OR REPLACE INTO users (id, email, password_hash, username, is_active, created_at, updated_at)
       VALUES (?,?,?,?,1, datetime('now'), datetime('now'))`,
      'list-test-user', 'list-test@example.com', '$2b$10$abcdefghijklmnopqrstuv', '列表测试用户'
    );

    const res = await request(app)
      .get('/api/admin/users/list')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);

    const row = res.body.data.find((u: any) => u.id === 'list-test-user');
    expect(row).toBeTruthy();
    expect(row.username).toBe('列表测试用户');

    // 关键断言：敏感字段不得出现在任何一行响应中
    for (const u of res.body.data) {
      expect(u.password_hash).toBeUndefined();
      expect(u.wechat_openid).toBeUndefined();
      expect(u.qq_openid).toBeUndefined();
      expect(u.custom_fields).toBeUndefined();
    }
  });
});
