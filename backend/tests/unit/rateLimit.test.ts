/**
 * @file rateLimit 单元测试（V1.10.1）
 * @description 验证固定窗口计数、429 + Retry-After、窗口重置与按 IP 隔离。
 *  通过 RATE_LIMIT_ENABLED=1 在测试环境显式开启限速器。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { createRateLimiter } from '../../src/middleware/rateLimit';

interface MockOut {
  res: Response;
  status: number;
  body: any;
  headers: Record<string, string | number>;
}

/** 构造最小 mock 请求（可覆盖 IP） */
function mockReq(ip = '203.0.113.7'): Partial<Request> {
  return {
    headers: { 'x-forwarded-for': ip },
    socket: { remoteAddress: '127.0.0.1' } as any,
    baseUrl: '/api/auth',
    path: '/login',
  };
}

/** 收集响应状态、体与响应头 */
function mockRes(): MockOut {
  const out: MockOut = { status: 200, body: null, headers: {} } as MockOut;
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(payload: any) {
      out.body = payload;
    },
    setHeader(name: string, value: string | number) {
      out.headers[name] = value;
    },
  };
  out.res = res as unknown as Response;
  return out;
}

describe('createRateLimiter', () => {
  beforeAll(() => {
    process.env.RATE_LIMIT_ENABLED = '1';
  });
  afterAll(() => {
    delete process.env.RATE_LIMIT_ENABLED;
  });

  it('窗口内超过 max 返回 429 + Retry-After', () => {
    const limiter = createRateLimiter({ max: 2, message: 'too many' });
    for (let i = 0; i < 2; i++) {
      const out = mockRes();
      limiter(mockReq() as Request, out.res, (() => {}) as NextFunction);
      expect(out.status).toBe(200);
    }
    const blocked = mockRes();
    limiter(mockReq() as Request, blocked.res, (() => {}) as NextFunction);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['Retry-After'])).toBeGreaterThan(0);
  });

  it('窗口过期后重新放行', async () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 30 });
    const first = mockRes();
    limiter(mockReq() as Request, first.res, (() => {}) as NextFunction);
    const second = mockRes();
    limiter(mockReq() as Request, second.res, (() => {}) as NextFunction);
    expect(second.status).toBe(429);
    await new Promise((r) => setTimeout(r, 45));
    const afterReset = mockRes();
    limiter(mockReq() as Request, afterReset.res, (() => {}) as NextFunction);
    expect(afterReset.status).toBe(200);
  });

  it('不同 IP 独立计数', () => {
    const limiter = createRateLimiter({ max: 1 });
    const a = mockRes();
    limiter(mockReq() as Request, a.res, (() => {}) as NextFunction);
    const b = mockRes();
    limiter(mockReq('198.51.100.9') as Request, b.res, (() => {}) as NextFunction);
    expect(b.status).toBe(200);
  });

  /**
   * V4.16.8 安全修复回归：限流桶键不得包含客户端可控的路径字符串。
   *
   * 历史缺陷：桶键为 `${instanceId}:${req.baseUrl}${req.path}:${ip}`。
   * Express 路由默认大小写不敏感且忽略尾斜杠，因此 /api/auth/login、/Login、
   * /LOGIN、/login/ 命中同一路由，但 req.path 原文不同 → 每次变换写法都会落入
   * 新的计数桶，限流被单字符绕过（登录爆破、OTP 邮件轰炸均受影响）。
   */
  it('同一 IP 变换路径大小写或尾斜杠不得绕过限流', () => {
    const limiter = createRateLimiter({ max: 2, message: 'too many' });

    const variants = [
      { baseUrl: '/api/auth', path: '/login' },
      { baseUrl: '/api/auth', path: '/Login' },
      { baseUrl: '/api/auth', path: '/LOGIN' },
      { baseUrl: '/api/auth', path: '/login/' },
    ];

    // 前两次（login、Login）应放行
    for (const v of variants.slice(0, 2)) {
      const out = mockRes();
      const req = { ...mockReq(), ...v } as unknown as Request;
      limiter(req, out.res, (() => {}) as NextFunction);
      expect(out.status).toBe(200);
    }

    // 之后无论怎么改写路径，都应继续落在同一桶内被拦截
    for (const v of variants.slice(2)) {
      const out = mockRes();
      const req = { ...mockReq(), ...v } as unknown as Request;
      limiter(req, out.res, (() => {}) as NextFunction);
      expect(out.status).toBe(429);
      expect(out.body.code).toBe('RATE_LIMITED');
    }
  });

  it('不同限速器实例互不干扰（instanceId 提供命名空间）', () => {
    const loginLimiter = createRateLimiter({ max: 1 });
    const codeLimiter = createRateLimiter({ max: 1 });

    const first = mockRes();
    loginLimiter(mockReq() as Request, first.res, (() => {}) as NextFunction);
    expect(first.status).toBe(200);

    // 同一 IP、同一路径，但属于另一个限速器实例 → 应有独立配额
    const second = mockRes();
    codeLimiter(mockReq() as Request, second.res, (() => {}) as NextFunction);
    expect(second.status).toBe(200);
  });
});
