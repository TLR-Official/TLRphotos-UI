/**
 * @file 照片路由集成测试
 * @description 测试照片列表查询、标签查询、图片代理安全检查等核心流程
 */

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';

let app: express.Application;

// 测试用户 ID 与对应的 JWT token
const TEST_USER_A = 'test-user-a-001';
const TEST_USER_B = 'test-user-b-002';
let tokenA: string;
let tokenB: string;
// 测试目标 photo id（运行时从已有 mock 数据中取一条）
let testPhotoId: string;
// V1.5.1：db 句柄在 initDb 后动态获取，避免模块顶层 import 时读错 DB_PATH
let db: import('../../src/db').Database;

beforeAll(async () => {
  // V1.5.1：测试库隔离，避免测试照片/点赞/浏览记录写进生产 database.db
  const testDbPath = path.join(__dirname, '../../data/test-photos-database.db');
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  process.env.DB_PATH = testDbPath;

  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');

  const dbModule = await import('../../src/db');
  await dbModule.initDb();
  db = dbModule.db;

  const photoRoutes = (await import('../../src/routes/photos')).default;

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
  app.use('/api/photos', photoRoutes);

  // 用与 photos.ts 相同的 JWT_SECRET 签发测试 token
  tokenA = jwt.sign({ userId: TEST_USER_A }, process.env.JWT_SECRET!);
  tokenB = jwt.sign({ userId: TEST_USER_B }, process.env.JWT_SECRET!);

  // 取一条已审核照片作为测试目标，确保详情接口能返回
  const photo = await db.get<{ id: string }>("SELECT id FROM photos WHERE status = 'approved' LIMIT 1");
  if (!photo) throw new Error('测试数据库中没有已审核照片，无法执行统计/点赞测试');
  testPhotoId = photo.id;

  // V1.7.0：loadAuthUser 会查 users 表，测试用户必须存在且 is_active=1 / 权限全开
  for (const u of [
    { id: TEST_USER_A, email: 'a@test.local', username: 'UserA' },
    { id: TEST_USER_B, email: 'b@test.local', username: 'UserB' },
  ]) {
    await db.run(
      'INSERT OR REPLACE INTO users (id, email, password_hash, username, is_active, banned_at, can_upload, can_view, can_download, can_like, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, 1, NULL, 1, 1, 1, 1, 1, ?, ?)',
      u.id, u.email, '$2b$10$placeholderhashplaceholderhashplaceholderhashplaceholder', u.username, new Date().toISOString(), new Date().toISOString()
    );
  }

  // 清理该照片上测试用户的历史点赞/浏览记录，保证测试初始状态干净
  await db.run('DELETE FROM photo_likes WHERE photo_id = ? AND user_id IN (?, ?)', testPhotoId, TEST_USER_A, TEST_USER_B);
  await db.run('DELETE FROM photo_views WHERE photo_id = ? AND viewer_key IN (?, ?)', testPhotoId, `user:${TEST_USER_A}`, `user:${TEST_USER_B}`);
});

describe('GET /api/photos', () => {
  it('应返回照片列表', async () => {
    const res = await request(app).get('/api/photos');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('应支持分页参数 page 和 limit', async () => {
    const res = await request(app)
      .get('/api/photos')
      .query({ page: 1, limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (res.body.data.length > 0) {
      expect(res.body.data.length).toBeLessThanOrEqual(10);
    }
  });

  it('应支持标签筛选', async () => {
    const res = await request(app)
      .get('/api/photos')
      .query({ tags: '风景' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('应支持搜索关键词', async () => {
    const res = await request(app)
      .get('/api/photos')
      .query({ search: '测试' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('应正确处理无效分页参数', async () => {
    const res = await request(app)
      .get('/api/photos')
      .query({ page: -1, limit: 0 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('GET /api/photos/tags', () => {
  it('应返回标签列表', async () => {
    const res = await request(app).get('/api/photos/tags');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});

describe('GET /api/photos/image/* 安全检查', () => {
  it('应在请求不存在的图片时返回占位图', async () => {
    const res = await request(app)
      .get('/api/photos/image/nonexistent-key-12345.jpg');

    // 应返回占位图或 404，不应 500
    expect(res.status).toBeLessThan(500);
  });

  it('应在 photoId 指向不存在的照片时继续处理', async () => {
    const res = await request(app)
      .get('/api/photos/image/some-key.jpg')
      .query({ photoId: 'nonexistent-id' });

    expect(res.status).toBeLessThan(500);
  });

  it('应正确处理 URL 编码的 OSS Key', async () => {
    const encodedKey = encodeURIComponent('photos/thumbnails/001.jpg');
    const res = await request(app)
      .get(`/api/photos/image/${encodedKey}`);

    expect(res.status).toBeLessThan(500);
  });
});

describe('POST /api/photos/upload/complete', () => {
  it('应在缺少 key 参数时返回 400', async () => {
    // V1.5.0：上传接口已强制登录，验证参数校验前需携带有效 token
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: '测试照片',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Key');
  });
});

// ============================================================================
// V4.13.0 预签名上传凭证（PRD 4.5 方案 A）
// ============================================================================
describe('V4.13.0 预签名上传凭证校验', () => {
  /** 登记一条上传凭证 */
  const insertIntent = async (
    key: string,
    userId: string,
    options: { expired?: boolean; consumed?: boolean } = {},
  ) => {
    const now = Date.now();
    await db.run(
      `INSERT OR REPLACE INTO photo_upload_intents (oss_key, user_id, created_at, expires_at, consumed_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        key,
        userId,
        new Date(now).toISOString(),
        new Date(options.expired ? now - 60_000 : now + 3_600_000).toISOString(),
        options.consumed ? new Date(now).toISOString() : null,
      ],
    );
  };

  it('未登记凭证的 Key 返回 403 UPLOAD_KEY_NOT_OWNED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/unknown-key.jpg', title: '未知凭证', category: 'railway', tags: ['普速机车'] });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('UPLOAD_KEY_NOT_OWNED');
  });

  it('他人凭证不可消费', async () => {
    await insertIntent('photos/intent-other.jpg', TEST_USER_A);
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ key: 'photos/intent-other.jpg', title: '他人凭证', category: 'railway', tags: ['普速机车'] });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('UPLOAD_KEY_NOT_OWNED');
  });

  it('已过期凭证返回 410 UPLOAD_SESSION_EXPIRED', async () => {
    await insertIntent('photos/intent-expired.jpg', TEST_USER_A, { expired: true });
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/intent-expired.jpg', title: '过期凭证', category: 'railway', tags: ['普速机车'] });

    expect(res.status).toBe(410);
    expect(res.body.code).toBe('UPLOAD_SESSION_EXPIRED');
  });

  it('已消费凭证返回 409 UPLOAD_KEY_CONSUMED', async () => {
    await insertIntent('photos/intent-used.jpg', TEST_USER_A, { consumed: true });
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/intent-used.jpg', title: '重复消费', category: 'railway', tags: ['普速机车'] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('UPLOAD_KEY_CONSUMED');
  });
});

// ============================================================================
// V3.2.0 注册号必填 / 热门意愿标记 / 注册号检索 / 大标签聚合
// ============================================================================
describe('V3.2.0 注册号与热门标记', () => {
  const REG_PHOTO_ID = 'reg-test-001';
  const HOT_PHOTO_ID = 'reg-test-002';
  const PLAIN_PHOTO_ID = 'reg-test-003';

  beforeAll(async () => {
    const now = new Date().toISOString();
    const insert = `INSERT OR REPLACE INTO photos
      (id, title, thumbnail_path, original_url, status, registration_number, is_hot, tags, created_at)
      VALUES (?, ?, 't', 'o', 'approved', ?, ?, ?, ?)`;
    await db.run(insert, REG_PHOTO_ID, '注册号测试机', 'B-1234', 0, '["regtagx"]', now);
    await db.run(insert, HOT_PHOTO_ID, '热门意愿机', 'B-9999', 1, '["regtagx","hottagx"]', now);
    await db.run(insert, PLAIN_PHOTO_ID, '存量无注册号机', null, 0, '["hottagx"]', now);
    // V4.16.8：/tags 引入 60s TTL 缓存，fixture 直接写库不会经过路由的失效钩子，
    // 因此在此显式失效，保证本 describe 内读到的是插入后的真实数据。
    const { invalidateTagsCache } = await import('../../src/services/tagsCache');
    invalidateTagsCache();
  });

  it('航空分区 upload/complete 缺注册号返回 400 REGISTRATION_REQUIRED（先于 OSS 调用）', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/test/x.webp', title: '缺注册号', category: 'aviation' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REGISTRATION_REQUIRED');
  });

  it('航空分区 upload/complete 注册号格式非法返回 400 REGISTRATION_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/test/x.webp', title: '非法注册号', category: 'aviation', registration_number: '!!' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REGISTRATION_REQUIRED');
  });

  it('upload/complete 缺少第二层标签返回 400 TAG_OBJECT_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/test/x.webp', title: '无标签', category: 'railway' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TAG_OBJECT_REQUIRED');
  });

  it('列表支持逗号分隔多标签（AND）与第三层属性筛选', async () => {
    await db.run(
      `INSERT INTO photos (id, title, thumbnail_path, original_url, tags, structured_tags, category, status, user_id, created_at)
       VALUES ('tag-filter-wide', '宽体机', 't', 'o', '["飞行器","宽体机"]', '{"机型类型":"宽体机"}', 'aviation', 'approved', ?, '2026-01-01T00:00:00.000Z')`,
      [TEST_USER_A]
    );
    await db.run(
      `INSERT INTO photos (id, title, thumbnail_path, original_url, tags, structured_tags, category, status, user_id, created_at)
       VALUES ('tag-filter-narrow', '窄体机', 't', 'o', '["飞行器","窄体机"]', '{"机型类型":"窄体机"}', 'aviation', 'approved', ?, '2026-01-02T00:00:00.000Z')`,
      [TEST_USER_A]
    );

    // 多标签 AND：同时匹配两个标签
    const multiTag = await request(app).get('/api/photos?tag=飞行器,宽体机');
    expect(multiTag.status).toBe(200);
    const multiTagIds = multiTag.body.data.map((p: any) => p.id);
    expect(multiTagIds).toContain('tag-filter-wide');
    expect(multiTagIds).not.toContain('tag-filter-narrow');

    // 第三层属性筛选：仅返回 structured_tags 命中键值的照片
    const attr = await request(app).get('/api/photos?tag_key=机型类型&tag_value=窄体机');
    expect(attr.status).toBe(200);
    const attrIds = attr.body.data.map((p: any) => p.id);
    expect(attrIds).toContain('tag-filter-narrow');
    expect(attrIds).not.toContain('tag-filter-wide');
  });

  it('tag 筛选兼容 structured_tags 字符串值（首页定稿标签分组口径）', async () => {
    await db.run(
      `INSERT OR REPLACE INTO photos (id, title, thumbnail_path, original_url, tags, structured_tags, category, status, user_id, created_at)
       VALUES ('tag-filter-structured', '结构化宽体机', 't', 'o', '["飞行器"]', '{"机型类型":"宽体机"}', 'aviation', 'approved', ?, '2026-01-03T00:00:00.000Z')`,
      [TEST_USER_A]
    );

    // 列表接口：tags 不含「宽体机」，但 structured_tags 的值命中
    const list = await request(app).get('/api/photos').query({ tag: '宽体机' });
    expect(list.status).toBe(200);
    expect(list.body.data.map((p: any) => p.id)).toContain('tag-filter-structured');

    // 搜索接口：同一口径
    const search = await request(app).get('/api/photos/search').query({ tag: '宽体机' });
    expect(search.status).toBe(200);
    expect(search.body.data.map((p: any) => p.id)).toContain('tag-filter-structured');
  });

  it('非航空分区 upload/complete 缺少注册号不得返回 REGISTRATION_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ key: 'photos/test/x.webp', title: '铁路无注册号', category: 'railway', tags: ['轨道车辆'] });

    // 测试环境未配置 OSS_BUCKET，后续 completeUpload 会 500；
    // 断言仅覆盖校验层：非航空分区不得因注册号缺失被 400 拦截
    expect(res.status).not.toBe(400);
    expect(res.body.code).not.toBe('REGISTRATION_REQUIRED');
  });

  it('搜索 registration 参数大小写不敏感命中', async () => {
    const res = await request(app).get('/api/photos/search').query({ registration: 'b-1234' });

    expect(res.status).toBe(200);
    const ids = res.body.data.map((p: any) => p.id);
    expect(ids).toContain(REG_PHOTO_ID);
    expect(ids).not.toContain(HOT_PHOTO_ID);
  });

  it('搜索 keyword 命中注册号（归一化大写匹配）', async () => {
    const res = await request(app).get('/api/photos/search').query({ keyword: 'b-9999' });

    expect(res.status).toBe(200);
    const ids = res.body.data.map((p: any) => p.id);
    expect(ids).toContain(HOT_PHOTO_ID);
  });

  it('搜索 is_hot=1 仅返回勾选热门意愿的照片', async () => {
    const res = await request(app).get('/api/photos/search').query({ is_hot: '1' });

    expect(res.status).toBe(200);
    const ids = res.body.data.map((p: any) => p.id);
    expect(ids).toContain(HOT_PHOTO_ID);
    expect(ids).not.toContain(REG_PHOTO_ID);
    expect(ids).not.toContain(PLAIN_PHOTO_ID);
  });

  it('GET /tags?with_counts=1 返回带计数大标签且按计数降序', async () => {
    const res = await request(app).get('/api/photos/tags').query({ with_counts: '1' });

    expect(res.status).toBe(200);
    const list = res.body.data as { name: string; count: number }[];
    expect(Array.isArray(list)).toBe(true);
    const hot = list.find((t) => t.name === 'hottagx');
    const reg = list.find((t) => t.name === 'regtagx');
    // hottagx 见于 HOT+PLAIN 两张已审核照片；regtagx 见于 REG+HOT 两张
    expect(hot?.count).toBe(2);
    expect(reg?.count).toBe(2);
    for (let i = 1; i < list.length; i++) {
      expect(list[i - 1].count).toBeGreaterThanOrEqual(list[i].count);
    }
  });

  it('GET /tags 默认仍返回字符串数组（向后兼容）', async () => {
    const res = await request(app).get('/api/photos/tags');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data).toContain('hottagx');
  });
});

// ============================================================================
// 图片统计与点赞 — V1.4.0 新增
// 覆盖：浏览去重（登录 user_id + 未登录 IP + 24h 窗口）、点赞强制登录、幂等、并发一致性
// ============================================================================

describe('图片统计与点赞', () => {
  it('未登录用户 GET /:id 应按 IP 去重，24h 内重复访问只 +1', async () => {
    // 清理该 IP 历史记录，保证测试从干净状态开始（避免之前测试运行残留）
    await db.run('DELETE FROM photo_views WHERE photo_id = ? AND viewer_key = ?', testPhotoId, 'ip:203.0.113.1');

    // 先取初始 views 数（详情接口内部会触发一次计数）
    const initial = await db.get<{ views: number }>('SELECT views FROM photos WHERE id = ?', testPhotoId);

    // 第一次访问：应该 +1（首次 IP）
    const res1 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('X-Forwarded-For', '203.0.113.1'); // 模拟 Nginx 反代后的真实 IP
    expect(res1.status).toBe(200);
    expect(res1.body.data.views).toBe(initial.views + 1);

    // 第二次访问（同 IP，24h 内）：不应 +1
    const res2 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('X-Forwarded-For', '203.0.113.1');
    expect(res2.body.data.views).toBe(initial.views + 1); // 仍是 +1，未再自增

    // 手动将 last_viewed_at 改为 25h 前，模拟窗口过期
    const oldTs = Date.now() - 25 * 60 * 60 * 1000;
    await db.run(
      "UPDATE photo_views SET last_viewed_at = ? WHERE photo_id = ? AND viewer_key = ?",
      oldTs, testPhotoId, 'ip:203.0.113.1'
    );

    // 第三次访问（窗口已过期）：应该 +1
    const res3 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('X-Forwarded-For', '203.0.113.1');
    expect(res3.body.data.views).toBe(initial.views + 2);
  });

  it('登录用户 GET /:id 应按 user_id 去重', async () => {
    const initial = await db.get<{ views: number }>('SELECT views FROM photos WHERE id = ?', testPhotoId);

    // 第一次访问（带 JWT）
    const res1 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res1.body.data.views).toBe(initial.views + 1);

    // 第二次访问（同 user，24h 内）：不应 +1
    const res2 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res2.body.data.views).toBe(initial.views + 1);
  });

  it('GET /:id 响应包含 is_liked 字段：登录已点赞返回 true，未登录返回 false', async () => {
    // 未登录：is_liked 应为 false
    const res1 = await request(app).get(`/api/photos/${testPhotoId}`);
    expect(res1.body.data).toHaveProperty('is_liked');
    expect(res1.body.data.is_liked).toBe(false);

    // 用户 A 点赞
    await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    // 用户 A 查询详情：is_liked 应为 true
    const res2 = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(res2.body.data.is_liked).toBe(true);

    // 清理点赞以便后续测试
    await request(app)
      .delete(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenA}`);
  });

  it('未登录 POST /:id/like 返回 401 + code: AUTH_REQUIRED', async () => {
    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .send({ userId: 'anonymous' }); // body 不再被使用，应被忽略

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('登录用户 POST /:id/like 第一次 +1，第二次幂等不变', async () => {
    const initial = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);

    // 第一次点赞：likes +1，is_liked=true
    const res1 = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res1.status).toBe(200);
    expect(res1.body.data.likes).toBe(initial.likes + 1);
    expect(res1.body.data.is_liked).toBe(true);

    // 第二次点赞（幂等）：likes 不变，is_liked=true
    const res2 = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res2.body.data.likes).toBe(initial.likes + 1);
    expect(res2.body.data.is_liked).toBe(true);

    // 数据库 photo_likes 中应只有一条记录
    const likeRows = await db.all(
      'SELECT * FROM photo_likes WHERE photo_id = ? AND user_id = ?',
      testPhotoId, TEST_USER_B
    );
    expect(likeRows.length).toBe(1);
  });

  it('登录用户 DELETE /:id/like 已点赞时 -1，未点赞幂等不变', async () => {
    // 前置：用户 B 在上一用例中已点赞
    const initial = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);

    // 取消点赞：likes -1，is_liked=false
    const res1 = await request(app)
      .delete(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res1.status).toBe(200);
    expect(res1.body.data.likes).toBe(initial.likes - 1);
    expect(res1.body.data.is_liked).toBe(false);

    // 再次取消（幂等）：likes 不变
    const res2 = await request(app)
      .delete(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res2.body.data.likes).toBe(initial.likes - 1);
    expect(res2.body.data.is_liked).toBe(false);

    // photo_likes 中应无记录
    const likeRows = await db.all(
      'SELECT * FROM photo_likes WHERE photo_id = ? AND user_id = ?',
      testPhotoId, TEST_USER_B
    );
    expect(likeRows.length).toBe(0);
  });

  it('并发点赞：100 个并发请求，最终 likes 数 == photo_likes 唯一行数', async () => {
    // 用 100 个不同用户 ID 并发点赞同一照片
    const userIds = Array.from({ length: 100 }, (_, i) => `concurrent-user-${i}`);
    const tokens = userIds.map(uid => jwt.sign({ userId: uid }, process.env.JWT_SECRET!));

    // V1.7.0：loadAuthUser 会查 users 表，并发用户必须存在且 is_active=1/权限全开
    const now = new Date().toISOString();
    for (const uid of userIds) {
      await db.run(
        'INSERT OR REPLACE INTO users (id, email, password_hash, username, is_active, banned_at, can_upload, can_view, can_download, can_like, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, 1, NULL, 1, 1, 1, 1, 1, ?, ?)',
        uid, `${uid}@test.local`, '$2b$10$placeholderhashplaceholderhashplaceholderhashplaceholder', uid, now, now
      );
    }

    // 清理可能的历史记录
    await db.run(
      `DELETE FROM photo_likes WHERE photo_id = ? AND user_id IN (${userIds.map(() => '?').join(',')})`,
      testPhotoId, ...userIds
    );

    const initial = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);

    // 并发发送 100 个点赞请求
    const responses = await Promise.all(
      tokens.map(t => request(app)
        .post(`/api/photos/${testPhotoId}/like`)
        .set('Authorization', `Bearer ${t}`)
      )
    );

    // 全部应成功
    responses.forEach(res => expect(res.status).toBe(200));

    // 最终 likes 数应等于初始值 + 100
    const finalPhoto = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);
    expect(finalPhoto.likes).toBe(initial.likes + 100);

    // photo_likes 唯一行数应等于 100
    const likeCount = await db.get<{ count: number }>(
      'SELECT COUNT(*) as count FROM photo_likes WHERE photo_id = ?',
      testPhotoId
    );
    expect(likeCount.count).toBe(100);

    // 清理并发测试的点赞记录
    await db.run(`DELETE FROM photo_likes WHERE photo_id = ? AND user_id IN (${userIds.map(() => '?').join(',')})`,
      testPhotoId, ...userIds);
    await db.run('UPDATE photos SET likes = ? WHERE id = ?', initial.likes, testPhotoId);
  });

  it('POST /:id/view 响应包含 counted 字段，且 24h 内重复请求只计 1 次', async () => {
    // 清理 IP 历史记录
    await db.run('DELETE FROM photo_views WHERE photo_id = ? AND viewer_key = ?', testPhotoId, 'ip:198.51.100.1');

    const initial = await db.get<{ views: number }>('SELECT views FROM photos WHERE id = ?', testPhotoId);

    // 第一次：counted=true
    const res1 = await request(app)
      .post(`/api/photos/${testPhotoId}/view`)
      .set('X-Forwarded-For', '198.51.100.1');
    expect(res1.status).toBe(200);
    expect(res1.body.data.counted).toBe(true);
    expect(res1.body.data.views).toBe(initial.views + 1);

    // 第二次（同 IP，24h 内）：counted=false
    const res2 = await request(app)
      .post(`/api/photos/${testPhotoId}/view`)
      .set('X-Forwarded-For', '198.51.100.1');
    expect(res2.body.data.counted).toBe(false);
    expect(res2.body.data.views).toBe(initial.views + 1); // 未自增

    // 清理
    await db.run('DELETE FROM photo_views WHERE photo_id = ? AND viewer_key = ?', testPhotoId, 'ip:198.51.100.1');
    await db.run('UPDATE photos SET views = ? WHERE id = ?', initial.views, testPhotoId);
  });
});

// ============================================================================
// V1.5.0 上传接口强制登录测试
// ============================================================================

describe('V1.5.0 上传接口强制登录', () => {
  it('POST /api/photos/upload/presigned 未登录返回 401 + AUTH_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/presigned')
      .send({ fileName: 'test.jpg' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('POST /api/photos/upload/complete 未登录返回 401 + AUTH_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/photos/upload/complete')
      .send({ key: 'photos/test.jpg' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });
});

// ============================================================================
// V1.7.0 用户封禁 + 精细化功能权限强制执行测试
// 用 TEST_USER_B（tokenB）作为受限用户，每条测试前重置其状态保证隔离
// ============================================================================

describe('V1.7.0 用户封禁强制下线', () => {
  // 每条测试前重置 TEST_USER_B：解封 + 权限全开
  async function resetUserB() {
    await db.run('UPDATE users SET is_active = 1, banned_at = NULL, can_upload = 1, can_view = 1, can_download = 1, can_like = 1 WHERE id = ?', TEST_USER_B);
  }

  it('封禁后 tokenB 调用点赞应返回 401 + USER_BANNED', async () => {
    await resetUserB();
    await db.run("UPDATE users SET is_active = 0, banned_at = ? WHERE id = ?", new Date().toISOString(), TEST_USER_B);

    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('USER_BANNED');
    expect(res.body.message).toContain('封禁');
  });

  it('封禁后 tokenB 访问照片详情应返回 401 + USER_BANNED', async () => {
    await resetUserB();
    await db.run("UPDATE users SET is_active = 0, banned_at = ? WHERE id = ?", new Date().toISOString(), TEST_USER_B);

    const res = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('USER_BANNED');
  });

  it('解封后 tokenB 可正常访问照片详情', async () => {
    await resetUserB();
    // 先封禁再解封，验证解封生效
    await db.run("UPDATE users SET is_active = 0, banned_at = ? WHERE id = ?", new Date().toISOString(), TEST_USER_B);
    await db.run('UPDATE users SET is_active = 1, banned_at = NULL WHERE id = ?', TEST_USER_B);

    const res = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('V1.7.0 精细化功能权限', () => {
  async function resetUserB() {
    await db.run('UPDATE users SET is_active = 1, banned_at = NULL, can_upload = 1, can_view = 1, can_download = 1, can_like = 1 WHERE id = ?', TEST_USER_B);
  }

  it('禁用 can_upload 后上传应返回 403 + PERMISSION_DENIED', async () => {
    await resetUserB();
    await db.run('UPDATE users SET can_upload = 0 WHERE id = ?', TEST_USER_B);

    const res = await request(app)
      .post('/api/photos/upload/complete')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ key: 'photos/test.jpg', title: 't' });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('PERMISSION_DENIED');
    expect(res.body.message).toContain('上传');
  });

  it('禁用 can_like 后点赞应返回 403 + PERMISSION_DENIED', async () => {
    await resetUserB();
    await db.run('UPDATE users SET can_like = 0 WHERE id = ?', TEST_USER_B);

    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
    expect(res.body.message).toContain('点赞');
  });

  it('禁用 can_view 后登录态访问详情应 403，匿名访问放行 200', async () => {
    await resetUserB();
    await db.run('UPDATE users SET can_view = 0 WHERE id = ?', TEST_USER_B);

    // 登录态：403
    const resAuth = await request(app)
      .get(`/api/photos/${testPhotoId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(resAuth.status).toBe(403);
    expect(resAuth.body.code).toBe('PERMISSION_DENIED');

    // 匿名：200（公开浏览放行）
    const resAnon = await request(app).get(`/api/photos/${testPhotoId}`);
    expect(resAnon.status).toBe(200);
    expect(resAnon.body.success).toBe(true);
  });

  it('禁用 can_download 后 download=1 应返回 403，匿名 download=1 应 401 需登录', async () => {
    await resetUserB();
    await db.run('UPDATE users SET can_download = 0 WHERE id = ?', TEST_USER_B);

    // 取测试照片的缩略图 key 构造图片代理 URL
    const photo = await db.get<{ thumbnail_path: string }>('SELECT thumbnail_path FROM photos WHERE id = ?', testPhotoId);
    const key = encodeURIComponent(photo.thumbnail_path);

    // 登录态 + can_download=0 → 403
    const resAuth = await request(app)
      .get(`/api/photos/image/${key}?photoId=${testPhotoId}&download=1`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(resAuth.status).toBe(403);
    expect(resAuth.body.code).toBe('PERMISSION_DENIED');

    // 匿名 download=1 → 401 需登录（用户确认：下载需登录）
    const resAnon = await request(app)
      .get(`/api/photos/image/${key}?photoId=${testPhotoId}&download=1`);
    expect(resAnon.status).toBe(401);
    expect(resAnon.body.code).toBe('AUTH_REQUIRED');
  });

  it('权限全开时 tokenB 可正常点赞', async () => {
    await resetUserB();
    // 清理可能的已点赞记录，确保测试幂等
    await db.run('DELETE FROM photo_likes WHERE photo_id = ? AND user_id = ?', testPhotoId, TEST_USER_B);

    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.is_liked).toBe(true);
  });
});

// V1.10.1 安全回归（ID:4 / ID:2 部分）
describe('V1.10.1 上传口认证前置（ID:4）', () => {
  it('匿名 POST /upload 应在 multer 前返回 401，而非 multer 的 400', async () => {
    const res = await request(app).post('/api/photos/upload');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('AUTH_REQUIRED');
    expect(JSON.stringify(res.body)).not.toMatch(/Unexpected field|multer/i);
  });

  it('匿名携带 multipart 也应 401，不进入文件解析', async () => {
    const res = await request(app)
      .post('/api/photos/upload')
      .field('probe', '1')
      .attach('image', Buffer.from('not-a-real-image'), { filename: 'probe.txt', contentType: 'text/plain' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('匿名不得读取未审核照片详情（ID:3/7 状态隔离回归）', async () => {
    // 插入一条匿名不可见的 pending 照片
    const pendingId = `pending-${Date.now()}`;
    await db.run(
      "INSERT INTO photos (id, title, status, user_id, thumbnail_path, original_url, created_at) VALUES (?, 'pending-probe', 'pending', ?, 'photos/thumbnails/pending-probe.webp', 'photos/original/pending-probe.jpg', ?)",
      pendingId, TEST_USER_A, new Date().toISOString()
    );
    const res = await request(app).get(`/api/photos/${pendingId}`);
    expect(res.status).toBe(404);
  });
});

// V2.0.0：账户功能（点赞 / 上传）须邮箱确权，email_verified=0 一律 403
describe('V2.0.0 邮箱确权门（requireVerifiedEmail）', () => {
  it('已登录但 email_verified=0 时点赞返回 403 EMAIL_VERIFICATION_REQUIRED', async () => {
    await db.run('UPDATE users SET email_verified = 0 WHERE id = ?', TEST_USER_A);

    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('EMAIL_VERIFICATION_REQUIRED');

    // 恢复确权状态，避免影响其他用例
    await db.run('UPDATE users SET email_verified = 1 WHERE id = ?', TEST_USER_A);
  });

  it('email 为空时点赞返回 403 EMAIL_VERIFICATION_REQUIRED', async () => {
    // 复用 tokenA 用户，临时清空邮箱（UNIQUE 允许多个 NULL）
    await db.run('UPDATE users SET email = NULL, email_verified = 0 WHERE id = ?', TEST_USER_A);

    const res = await request(app)
      .post(`/api/photos/${testPhotoId}/like`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('EMAIL_VERIFICATION_REQUIRED');

    await db.run('UPDATE users SET email = ?, email_verified = 1 WHERE id = ?', 'a@test.local', TEST_USER_A);
  });
});

describe('V4.10.0 公开详情不暴露经纬度', () => {
  it('GET /api/photos/:id 响应中不应包含 latitude / longitude', async () => {
    await db.run('UPDATE photos SET latitude = 31.230416, longitude = 121.473701 WHERE id = ?', testPhotoId);

    const res = await request(app).get(`/api/photos/${testPhotoId}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).not.toHaveProperty('latitude');
    expect(res.body.data).not.toHaveProperty('longitude');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// V4.17.11 回归：同一用户并发点赞/取消点赞的幂等性与计数一致性
// ═══════════════════════════════════════════════════════════════════════════
describe('V4.17.11 点赞/取消点赞并发一致性', () => {
  it('同一用户 20 个并发点赞：全部 200 且 likes 只 +1；并发取消后不出现负数', async () => {
    // 先清理该用户对测试照片的点赞，恢复到未点赞状态并记录初始计数
    await db.run('DELETE FROM photo_likes WHERE photo_id = ? AND user_id = ?', testPhotoId, TEST_USER_A);
    const before = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);
    // 归位计数，使断言可量化
    await db.run('UPDATE photos SET likes = ? WHERE id = ?', before.likes, testPhotoId);

    const likeResponses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app).post(`/api/photos/${testPhotoId}/like`).set('Authorization', `Bearer ${tokenA}`)
      )
    );
    // 关键断言 1：并发重复点赞不得有 500（旧实现会撞唯一约束返回 500）
    likeResponses.forEach((r) => expect(r.status).toBe(200));

    const afterLike = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);
    expect(afterLike.likes).toBe(before.likes + 1);

    const rows = await db.get<{ c: number }>(
      'SELECT COUNT(*) AS c FROM photo_likes WHERE photo_id = ? AND user_id = ?',
      testPhotoId, TEST_USER_A
    );
    expect(rows.c).toBe(1);

    // 并发取消 20 次：只允许扣减一次
    const unlikeResponses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app).delete(`/api/photos/${testPhotoId}/like`).set('Authorization', `Bearer ${tokenA}`)
      )
    );
    unlikeResponses.forEach((r) => expect(r.status).toBe(200));

    const afterUnlike = await db.get<{ likes: number }>('SELECT likes FROM photos WHERE id = ?', testPhotoId);
    expect(afterUnlike.likes).toBe(before.likes);

    const rowsAfter = await db.get<{ c: number }>(
      'SELECT COUNT(*) AS c FROM photo_likes WHERE photo_id = ? AND user_id = ?',
      testPhotoId, TEST_USER_A
    );
    expect(rowsAfter.c).toBe(0);
  });
});
