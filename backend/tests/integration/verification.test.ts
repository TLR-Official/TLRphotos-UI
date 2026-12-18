/**
 * @file 人机验证流程集成测试（V1.8.0）
 * @description 覆盖 Cloudflare Turnstile 人机验证核心链路：
 *              1. 高危操作 fail-closed 拦截（未验证 + 未携带 tokens → 拒绝）
 *              2. 测试环境 tokens 参数合法绕过（NODE_ENV=test + TEST_BYPASS_TOKEN 匹配）
 *              3. 168h 验证状态：已验证用户免重复验证、状态可查询、verify 端点可刷新
 *              4. 退出登录验证状态立即失效
 *              5. IP 绑定：IP 变更后验证状态立即失效
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';

// V2.0.0：纯邮箱注册，邮件通道打桩捕获明文码（原短信通道已移除）
const otpCapture = vi.hoisted(() => ({ codes: new Map<string, string>() }));

vi.mock('../../src/services/aliMailService', () => ({
  sendMailCode: vi.fn(async (to: string, code: string) => {
    otpCapture.codes.set(to, code);
  }),
}));

const BYPASS_TOKEN = 'test-verification-bypass';

/** 无注入应用：走真实验证门（Turnstile 未配置 → fail-closed 拒绝） */
let appGate: express.Application;
/** 注入 tokens 的应用：测试环境合法绕过，用于建立正常流程数据 */
let appBypass: express.Application;

let token = '';
let sessionToken = '';

beforeAll(async () => {
  const testDbPath = path.join(__dirname, '../../data/test-verification-database.db');
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }
  process.env.DB_PATH = testDbPath;
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
  process.env.TEST_BYPASS_TOKEN = BYPASS_TOKEN;
  // 显式移除 Turnstile 配置，验证 fail-closed 行为（vitest 不加载 .env，防御性兜底）
  delete process.env.TURNSTILE_SECRET;
  delete process.env.TURNSTILE_HOSTNAMES;

  const { initDb } = await import('../../src/db');
  await initDb();

  const authRoutes = (await import('../../src/routes/auth')).default;
  const verificationRoutes = (await import('../../src/routes/verification')).default;

  appGate = express();
  appGate.use(express.json());
  appGate.use('/api/auth', authRoutes);
  appGate.use('/api/verification', verificationRoutes);

  appBypass = express();
  appBypass.use(express.json());
  appBypass.use((req, _res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    req.body.tokens = BYPASS_TOKEN;
    next();
  });
  appBypass.use('/api/auth', authRoutes);
  appBypass.use('/api/verification', verificationRoutes);
});

/** V2.0.0：经绕过应用完成「取邮箱码 + 注册」全流程（appBypass 注入 tokens 跳过 Turnstile） */
async function registerViaBypass(email: string, username?: string) {
  const send = await request(appBypass).post('/api/auth/email/code/send').send({ email, scene: 'register' });
  expect(send.status).toBe(200);
  return request(appBypass)
    .post('/api/auth/register')
    .send({ email, password: 'Test123456', username, code: otpCapture.codes.get(email) });
}

describe('高危操作 fail-closed 验证门', () => {
  it('注册未携带 tokens 且 Turnstile 未配置时应被拦截（fail-closed）', async () => {
    // V2.0.0：携带格式合法的邮箱验证码才能越过入口格式校验，抵达 Turnstile 验证门
    const res = await request(appGate)
      .post('/api/auth/register')
      .send({ email: `gate-${Date.now()}@example.com`, password: 'Test123456', code: '123456' });

    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('HUMAN_VERIFICATION_REQUIRED');
    // Turnstile 未配置时 siteverify 前置检查返回 503；配置存在但校验失败为 403
    expect([403, 503]).toContain(res.status);
  });

  it('登录在无验证状态且未携带 tokens 时应被拦截（fail-closed）', async () => {
    // 先经绕过通道准备用户（V2.0.0：注册需邮箱验证码）
    const reg = await registerViaBypass('gate-login@example.com', 'gateuser');
    expect(reg.status).toBe(201);

    // 注册成功即建立 168h 验证状态；为还原「无验证状态」前置条件，直接清除该用户状态
    const dbModule = await import('../../src/db');
    await dbModule.db.run('DELETE FROM user_verifications');

    const res = await request(appGate)
      .post('/api/auth/login')
      .send({ email: 'gate-login@example.com', password: 'Test123456' });

    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('HUMAN_VERIFICATION_REQUIRED');
  });
});

describe('tokens 绕过与验证状态生命周期', () => {
  it('携带 tokens 注册并登录成功，登录即建立 168h 验证状态', async () => {
    // V2.0.0：注册需邮箱验证码（email/code/send 与 register 均走 tokens 绕过通道）
    const reg = await registerViaBypass('bypass@example.com', 'bypassuser');
    expect(reg.status).toBe(201);

    const login = await request(appBypass)
      .post('/api/auth/login')
      .send({ email: 'bypass@example.com', password: 'Test123456', remember: true });
    expect(login.status).toBe(200);
    expect(login.body.data.token).toBeTruthy();
    expect(login.body.data.session_token).toBeTruthy();

    token = login.body.data.token;
    sessionToken = login.body.data.session_token;
  });

  it('168h 内已验证用户未登出且 IP 未变时无需重复验证即可再次登录', async () => {
    // appGate 不注入 tokens：能成功登录说明验证门因有效验证状态放行
    const res = await request(appGate)
      .post('/api/auth/login')
      .send({ email: 'bypass@example.com', password: 'Test123456', remember: true });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('GET /api/verification/status 返回已验证状态与到期时间', async () => {
    const res = await request(appBypass)
      .get('/api/verification/status')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.verified).toBe(true);
    expect(res.body.data.verified_at).toBeTruthy();
    expect(res.body.data.expires_at).toBeTruthy();
  });

  it('POST /api/verification/verify 携带 tokens 校验通过并刷新状态', async () => {
    const res = await request(appBypass)
      .post('/api/verification/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'photo_upload' });

    expect(res.status).toBe(200);
    expect(res.body.data.verified).toBe(true);
  });

  it('POST /api/verification/verify 非法 action 返回 400', async () => {
    const res = await request(appBypass)
      .post('/api/verification/verify')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'not_an_action' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('未登录调用验证接口返回 401', async () => {
    const res = await request(appBypass).get('/api/verification/status');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('退出登录后验证状态立即失效', async () => {
    const logout = await request(appBypass)
      .post('/api/auth/logout')
      .set('x-session-token', sessionToken);
    expect(logout.status).toBe(200);

    // JWT 仍有效（loadAuthUser 仅校验 JWT），但验证状态已被登出清除
    const res = await request(appBypass)
      .get('/api/verification/status')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.verified).toBe(false);
  });

  it('验证状态绑定 IP：IP 变更后立即失效', async () => {
    // 重新登录建立状态
    const login = await request(appBypass)
      .post('/api/auth/login')
      .send({ email: 'bypass@example.com', password: 'Test123456', remember: true });
    expect(login.status).toBe(200);
    token = login.body.data.token;

    // 直接改库模拟 IP 变更
    const dbModule = await import('../../src/db');
    await dbModule.db.run("UPDATE user_verifications SET ip = '203.0.113.9'");

    const res = await request(appBypass)
      .get('/api/verification/status')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.verified).toBe(false);
  });
});

describe('人机验证临时撤销开关（V4.16.2）', () => {
  afterEach(() => {
    delete process.env.HUMAN_VERIFICATION_ENABLED;
  });

  it('HUMAN_VERIFICATION_ENABLED=off 时未携带令牌也可发送验证码并完成注册', async () => {
    process.env.HUMAN_VERIFICATION_ENABLED = 'off';

    // appGate 既不注入 tokens，也未配置 Turnstile：开关关闭后应直接放行
    const email = `off-gate-${Date.now()}@example.com`;
    const send = await request(appGate)
      .post('/api/auth/email/code/send')
      .send({ email, scene: 'register' });
    expect(send.status).toBe(200);

    const reg = await request(appGate)
      .post('/api/auth/register')
      .send({ email, password: 'Test123456', code: otpCapture.codes.get(email) });
    expect(reg.status).toBe(201);
  });

  it('开关关闭时 ensureHumanVerified 直接放行，开关恢复后重新要求验证', async () => {
    const { ensureHumanVerified, isHumanVerificationEnabled } = await import(
      '../../src/services/verificationService'
    );
    const fakeReq = { body: {}, headers: {}, socket: {} } as any;

    process.env.HUMAN_VERIFICATION_ENABLED = 'off';
    expect(isHumanVerificationEnabled()).toBe(false);
    await expect(ensureHumanVerified('user', 'no-such-user', fakeReq)).resolves.toBeNull();

    delete process.env.HUMAN_VERIFICATION_ENABLED;
    expect(isHumanVerificationEnabled()).toBe(true);
    const denied = await ensureHumanVerified('user', 'no-such-user', fakeReq);
    expect(denied?.status).toBe(403);
    expect(denied?.payload.code).toBe('HUMAN_VERIFICATION_REQUIRED');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.9 安全修复：未过人机验证不得探测邮箱是否注册
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.9 邮箱枚举防护：Turnstile 校验前置于存在性判断', () => {
  /**
   * 历史缺陷：`POST /api/auth/email/code/send` 先做邮箱存在性判断
   * （login 不存在 → 404 EMAIL_NOT_REGISTERED，register 已存在 → 409 ALREADY_REGISTERED），
   * 之后才做 Turnstile 校验。于是任意匿名请求**不带任何 turnstile_token**
   * 就能批量判定「某邮箱是否为本站用户」。
   *
   * 修复后顺序为：格式校验 → Turnstile → 存在性判断 → 发码。
   * 未通过人机验证的请求，无论邮箱是否存在，都应返回同一个人机验证错误。
   */
  it('未通过人机验证时：未注册邮箱与已注册邮箱返回相同的 HUMAN_VERIFICATION_REQUIRED', async () => {
    // 先经绕过通道准备一个真实存在的账号
    const reg = await registerViaBypass('enum-exists@example.com', 'enumuser');
    expect(reg.status).toBe(201);

    const unregistered = await request(appGate)
      .post('/api/auth/email/code/send')
      .send({ email: `enum-missing-${Date.now()}@example.com`, scene: 'login' });

    const registered = await request(appGate)
      .post('/api/auth/email/code/send')
      .send({ email: 'enum-exists@example.com', scene: 'login' });

    // 关键断言：不得出现 404 EMAIL_NOT_REGISTERED（那等于告诉攻击者「该邮箱未注册」）
    expect(unregistered.body.code).toBe('HUMAN_VERIFICATION_REQUIRED');
    expect(registered.body.code).toBe('HUMAN_VERIFICATION_REQUIRED');
    expect(unregistered.body.code).toBe(registered.body.code);
    expect(unregistered.status).toBe(registered.status);
  });

  it('register 场景未通过人机验证时：已存在邮箱不得返回 409 ALREADY_REGISTERED', async () => {
    const res = await request(appGate)
      .post('/api/auth/email/code/send')
      .send({ email: 'enum-exists@example.com', scene: 'register' });

    expect(res.body.code).toBe('HUMAN_VERIFICATION_REQUIRED');
    expect(res.body.code).not.toBe('ALREADY_REGISTERED');
  });

  it('通过人机验证（测试绕过令牌）后，存在性判断仍按原语义返回', async () => {
    const res = await request(appBypass)
      .post('/api/auth/email/code/send')
      .send({ email: `enum-missing-bypass-${Date.now()}@example.com`, scene: 'login' });

    // 绕过 Turnstile 后，仍应正确告知「该邮箱未注册」（功能语义不变）
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('EMAIL_NOT_REGISTERED');
  });
});
