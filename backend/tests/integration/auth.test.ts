/**
 * @file 认证路由集成测试
 * @description 测试用户注册、登录、登出、获取当前用户信息等核心认证流程
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';

// V2.0.0：纯邮箱注册，邮件通道打桩捕获明文码，不触达真实网络（原短信通道已移除）
const otpCapture = vi.hoisted(() => ({ codes: new Map<string, string>() }));

vi.mock('../../src/services/aliMailService', () => ({
  sendMailCode: vi.fn(async (to: string, code: string) => {
    otpCapture.codes.set(to, code);
  }),
}));

// 测试用 Express 应用
let app: express.Application;
let createCodeRecord: typeof import('../../src/services/otpService').createCodeRecord;

// 测试前初始化数据库和路由
beforeAll(async () => {
  // 使用测试数据库
  const testDbPath = path.join(__dirname, '../../data/test-database.db');

  // 删除旧的测试数据库
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  // 设置环境变量
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
  // V1.5.1：真正把测试库路径传给 db.ts（dbPath 读 DB_PATH 环境变量），
  // 原 bug：只算了 testDbPath 却没赋值，导致测试用户写进生产 database.db
  process.env.DB_PATH = testDbPath;

  // 动态导入以使用正确的环境变量
  const { initDb } = await import('../../src/db');
  await initDb();

  const authRoutes = (await import('../../src/routes/auth')).default;
  ({ createCodeRecord } = await import('../../src/services/otpService'));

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
  app.use('/api/auth', authRoutes);
});

/** V2.0.0：注册前必须先经 email/code/send 获取 6 位邮箱验证码（邮件通道已打桩捕获明文码） */
async function requestRegisterCode(email: string): Promise<string> {
  const res = await request(app).post('/api/auth/email/code/send').send({ email, scene: 'register' });
  expect(res.status).toBe(200);
  return otpCapture.codes.get(email)!;
}

describe('POST /api/auth/register', () => {
  it('应成功注册新用户', async () => {
    const uniqueEmail = `test-${Date.now()}@example.com`;
    const code = await requestRegisterCode(uniqueEmail);
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: uniqueEmail,
        password: 'Test123456',
        username: 'testuser',
        code,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    // V1.11.0：响应结构调整为 data.user + token + session_token
    expect(res.body.data.user).toHaveProperty('id');
    expect(res.body.data.user.email).toBe(uniqueEmail);
    expect(res.body.data.user.username).toBe('testuser');
    expect(res.body.data.token).toBeTruthy();
    // 不应返回密码
    expect(res.body.data.user).not.toHaveProperty('password_hash');
  });

  it('应拒绝缺少邮箱的注册', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        password: 'Test123456',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('应拒绝缺少密码的注册', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `test2-${Date.now()}@example.com`,
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('应拒绝重复邮箱注册', async () => {
    const dupEmail = `dup-${Date.now()}@example.com`;
    // 先注册一个用户（V1.11.0：携带验证码）
    const code1 = await requestRegisterCode(dupEmail);
    await request(app)
      .post('/api/auth/register')
      .send({
        email: dupEmail,
        password: 'Test123456',
        username: 'user1',
        code: code1,
      });

    // 再用相同邮箱注册：已注册邮箱经 email/code/send(register) 取码会 409，
    // 直接写入验证码记录模拟并发间隙，走到底层唯一性校验
    const code2 = await createCodeRecord(dupEmail, 'register', '127.0.0.1');
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: dupEmail,
        password: 'Test123456',
        username: 'user2',
        code: code2,
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });

  it('应允许不提供用户名注册', async () => {
    const uniqueEmail = `nousername-${Date.now()}@example.com`;
    const code = await requestRegisterCode(uniqueEmail);
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: uniqueEmail,
        password: 'Test123456',
        code,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
  });
});

describe('POST /api/auth/login', () => {
  beforeAll(async () => {
    // 注册测试用户（V1.11.0：需先获取验证码；登录走 tokens 绕过路径直接签发 JWT）
    const code = await requestRegisterCode('login@example.com');
    await request(app)
      .post('/api/auth/register')
      .send({
        email: 'login@example.com',
        password: 'Test123456',
        username: 'loginuser',
        code,
      });
  });

  it('应成功登录并返回 token', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'login@example.com',
        password: 'Test123456',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveProperty('token');
    expect(res.body.data).toHaveProperty('user');
    expect(res.body.data.user.email).toBe('login@example.com');
  });

  it('应拒绝错误密码', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'login@example.com',
        password: 'WrongPassword',
      });

    expect(res.body.success).toBe(false);
  });

  it('应拒绝不存在的用户', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'nonexistent@example.com',
        password: 'Test123456',
      });

    expect(res.body.success).toBe(false);
  });

  it('应拒绝缺少邮箱的登录', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        password: 'Test123456',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/auth/me', () => {
  it('应在携带有效 token 时返回当前用户信息', async () => {
    // 先登录获取 token
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'login@example.com',
        password: 'Test123456',
      });

    const token = loginRes.body.data.token;

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.email).toBe('login@example.com');
  });

  it('应在无 token 时返回 401', async () => {
    const res = await request(app)
      .get('/api/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('应在 token 无效时返回 401', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid-token');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('应在 token 格式错误时返回 401', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'InvalidFormat token');

    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('应成功登出', async () => {
    const res = await request(app)
      .post('/api/auth/logout');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('应在携带 session token 时登出并清除会话', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('x-session-token', 'some-session-token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

// V1.10.1 安全回归（ID:5）：非字符串字段不得进入 ORM 绑定，
// 响应不得回显 SQLITE_* 等引擎错误细节
describe('V1.10.1 入口类型校验（ID:5）', () => {
  const badPayloads = [
    { label: 'email 对象', body: { email: { $ne: 'x' }, password: 'x' } },
    { label: 'email 数组', body: { email: ['a@b.com'], password: 'x' } },
    { label: 'email null', body: { email: null, password: 'x' } },
    { label: 'password 对象', body: { email: `x-${Date.now()}@example.com`, password: { x: 1 } } },
  ];

  for (const { label, body } of badPayloads) {
    it(`login 应拒绝${label}且不泄露引擎信息`, async () => {
      const res = await request(app).post('/api/auth/login').send(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(JSON.stringify(res.body)).not.toMatch(/SQLITE|column index|errno/i);
    });

    it(`register 应拒绝${label}且不泄露引擎信息`, async () => {
      const res = await request(app).post('/api/auth/register').send(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(JSON.stringify(res.body)).not.toMatch(/SQLITE|column index|errno/i);
    });
  }

  it('应拒绝超长 email/password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: `${'a'.repeat(260)}@b.com`, password: 'x' });
    expect(res.status).toBe(400);
  });
});

// V2.0.0：账号标识仅接受邮箱格式，手机号形态字符串一律拒绝
describe('V2.0.0 纯邮箱账号体系', () => {
  it('login 收到手机号形态字符串返回 400 INVALID_PARAMS', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: '13812345678', password: 'Test123456' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_PARAMS');
  });

  it('register 收到手机号形态字符串返回 400 INVALID_PARAMS', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: '13812345678', password: 'Test123456', code: '123456' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_PARAMS');
  });
});

// V4.12.0（PRD 4.4 / A9）：昵称每个自然年最多修改 3 次，第 4 次应被拒绝
describe('PUT /api/auth/me 昵称修改限制', () => {
  it('同一年内第 4 次修改昵称返回 403 NICKNAME_CHANGE_LIMIT', async () => {
    const email = `nickname-limit-${Date.now()}@example.com`;
    const code = await requestRegisterCode(email);
    const registered = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'Test123456', username: 'nickname-limit-user', code });
    expect(registered.status).toBe(201);
    const token = registered.body.data.token as string;

    for (let i = 1; i <= 3; i += 1) {
      const res = await request(app)
        .put('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ username: `nickname-limit-${i}-${Date.now()}` });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    }

    const fourth = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ username: `nickname-limit-4-${Date.now()}` });
    expect(fourth.status).toBe(403);
    expect(fourth.body.code).toBe('NICKNAME_CHANGE_LIMIT');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.7 令牌版本：改密后旧 JWT 立即失效
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.7 改密使旧 JWT 失效（token_version）', () => {
  /**
   * 历史缺口：JWT 无状态、有效期 24h，改密只删「记住我」会话（V4.17.3），
   * 被盗的 JWT 在剩余有效期内依然可用 —— 「修改密码」这一安全动作无法把攻击者踢下线。
   * 管理员侧早已有 token_version 机制，用户侧一直缺失。
   *
   * 修复：users 增加 token_version，JWT 载荷携带 tv，校验时比对；
   * 改密时 +1 使所有旧令牌立即失效。
   */
  it('改密后旧 token 访问 /me 应返回 401 TOKEN_REVOKED', async () => {
    const email = `tv-revoke-${Date.now()}@example.com`;
    const code = await requestRegisterCode(email);
    const registered = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'OldPass12345', username: 'tv-revoke-user', code });
    expect(registered.status).toBe(201);
    const oldToken = registered.body.data.token as string;

    // 旧 token 改密前可用
    const before = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(before.status).toBe(200);

    // 使用旧 token 修改密码
    const changed = await request(app)
      .put('/api/auth/me/password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ oldPassword: 'OldPass12345', newPassword: 'NewPass67890' });
    expect(changed.status).toBe(200);

    // 关键断言：改密后同一个旧 token 必须立即失效
    const after = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('TOKEN_REVOKED');
  });

  it('改密后可用新密码重新登录并获得可用 token', async () => {
    const email = `tv-relogin-${Date.now()}@example.com`;
    const code = await requestRegisterCode(email);
    const registered = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'FirstPass123', username: 'tv-relogin-user', code });
    const firstToken = registered.body.data.token as string;

    await request(app)
      .put('/api/auth/me/password')
      .set('Authorization', `Bearer ${firstToken}`)
      .send({ oldPassword: 'FirstPass123', newPassword: 'SecondPass456' });

    // 用新密码登录
    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'SecondPass456' });
    // 登录流程可能要求 OTP，此处只断言不是认证失败即可
    expect([200, 202]).toContain(relogin.status);

    if (relogin.status === 200 && relogin.body?.data?.token) {
      const fresh = relogin.body.data.token as string;
      const me = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${fresh}`);
      expect(me.status).toBe(200);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.12 回归：PUT /me 未携带 custom_fields 时不得清空已有自定义资料项
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.12 PUT /me custom_fields 不被隐式清空', () => {
  it('只改简介（不传 custom_fields）应保留原有自定义资料项', async () => {
    const email = `cf-keep-${Date.now()}@example.com`;
    const code = await requestRegisterCode(email);
    const registered = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'Test123456', username: 'cf-keep-user', code });
    expect(registered.status).toBe(201);
    const token = registered.body.data.token as string;

    // 1) 先写入自定义资料项
    const first = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ custom_fields: { 常驻机型: { value: 'A320', isPrivate: false } } });
    expect(first.status).toBe(200);

    // 2) 只修改 bio，不带 custom_fields 字段
    const second = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ bio: '只改简介' });
    expect(second.status).toBe(200);

    // 3) 关键断言：自定义资料项仍在
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.custom_fields).toBeTruthy();
    expect(me.body.data.custom_fields['常驻机型']?.value).toBe('A320');

    // 4) 显式传空对象仍可清空（保持既有语义）
    const third = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ custom_fields: {} });
    expect(third.status).toBe(200);
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(Object.keys(me2.body.data.custom_fields || {})).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.13 回归：/refresh 的封禁/禁用检查 + 新 JWT 携带 tv
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.13 /refresh 安全检查', () => {
  async function registerUser(prefix: string) {
    const email = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    const code = await requestRegisterCode(email);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'Test123456', username: `${prefix}-user`, code });
    expect(res.status).toBe(201);
    return {
      email,
      token: res.body.data.token as string,
      session_token: res.body.data.session_token as string,
    };
  }

  it('被永久封禁的用户用 session_token 刷新应 401 USER_BANNED', async () => {
    const { db } = await import('../../src/db');
    const u = await registerUser('refresh-banned');
    expect(u.session_token).toBeTruthy();

    await db.run(
      'UPDATE users SET banned_at = ?, banned_until = NULL, is_active = 0 WHERE email = ?',
      [new Date().toISOString(), u.email]
    );

    const res = await request(app).post('/api/auth/refresh').send({ session_token: u.session_token });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('USER_BANNED');
  });

  it('被禁用的用户刷新应 401 USER_DISABLED', async () => {
    const { db } = await import('../../src/db');
    const u = await registerUser('refresh-disabled');
    await db.run('UPDATE users SET is_active = 0 WHERE email = ?', [u.email]);

    const res = await request(app).post('/api/auth/refresh').send({ session_token: u.session_token });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('USER_DISABLED');
  });

  it('正常用户刷新得到的新 token 可访问 /me（且 tv 校验通过）', async () => {
    const u = await registerUser('refresh-ok');
    const res = await request(app).post('/api/auth/refresh').send({ session_token: u.session_token });
    expect(res.status).toBe(200);
    const newToken = res.body.data.token as string;
    expect(newToken).toBeTruthy();

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${newToken}`);
    expect(me.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.14 安全回归：website 只允许 http(s) 协议（防 javascript: 存储型 XSS）
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.14 PUT /me website 协议校验', () => {
  it('javascript: 协议的 website 应 400 INVALID_WEBSITE，https 正常', async () => {
    const email = `site-url-${Date.now()}@example.com`;
    const code = await requestRegisterCode(email);
    const registered = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'Test123456', username: 'site-url-user', code });
    expect(registered.status).toBe(201);
    const token = registered.body.data.token as string;

    const bad = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ website: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_WEBSITE');

    const ok = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ website: 'https://example.com/profile' });
    expect(ok.status).toBe(200);
  });
});
