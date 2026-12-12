/**
 * @file 头像上传与持久化集成测试（V4.16.1）
 * @description
 *  覆盖头像全链路：
 *  1. 上传成功后写入 users.avatar_url，并通过 /uploads 静态目录可访问；
 *  2. 立即读取 /auth/me 与重新登录（同一令牌多端）均返回新头像；
 *  3. 保存其他资料不会清空头像（增量更新），仅传头像字段也不会清空资料；
 *  4. 二次上传替换头像并清理旧文件；
 *  5. 超大文件、格式不支持、伪造图片内容与未登录等边界错误。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';
import os from 'os';

let app: express.Application;
let db: any;
let token: string;
let uploadsDir: string;

const USER_ID = 'avatar-test-user';
/** 1x1 透明 PNG（合法图片，供 sharp 内容校验通过） */
const PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

beforeAll(async () => {
  // 使用独立临时上传目录，避免污染 backend/uploads
  uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlr-avatar-test-'));
  process.env.UPLOADS_DIR = uploadsDir;

  const testDbPath = path.join(__dirname, '../../data/test-avatar-database.db');
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  process.env.DB_PATH = testDbPath;
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
  process.env.TEST_BYPASS_TOKEN = 'test-verification-bypass';

  const dbModule = await import('../../src/db');
  await dbModule.initDb();
  db = dbModule.db;

  // 预置已确权用户（头像上传要求邮箱确权）
  const now = new Date().toISOString();
  await db.run(
    `INSERT OR REPLACE INTO users
     (id, email, password_hash, username, avatar_url, bio, website, location, is_active, banned_at,
      can_upload, can_view, can_download, can_like, email_verified, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 1, NULL, 1, 1, 1, 1, 1, ?, ?)`,
    [USER_ID, 'avatar@test.local', 'placeholder', '头像测试用户', '原简介', 'https://example.com', '深圳', now, now]
  );

  const authRoutes = (await import('../../src/routes/auth')).default;
  const { UPLOADS_DIR } = await import('../../src/config/paths');

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    next();
  });
  app.use('/api/auth', authRoutes);
  // 与 server.ts 一致：静态目录挂载同一上传目录
  app.use('/uploads', express.static(UPLOADS_DIR));

  token = jwt.sign({ userId: USER_ID }, process.env.JWT_SECRET!);
});

afterAll(async () => {
  await db?.close();
  fs.rmSync(uploadsDir, { recursive: true, force: true });
});

/** 头像上传请求：带上测试环境人机验证绕过字段 */
function uploadAvatar(
  buffer: Buffer,
  filename = 'avatar.png',
  contentType = 'image/png',
) {
  return request(app)
    .post('/api/auth/me/avatar')
    .set('Authorization', `Bearer ${token}`)
    .field('tokens', 'test-verification-bypass')
    .attach('avatar', buffer, { filename, contentType });
}

describe('头像上传持久化', () => {
  it('上传成功后返回 /uploads 路径，并写入数据库与磁盘', async () => {
    const res = await uploadAvatar(PNG_BUFFER);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const avatarUrl = res.body.data.avatar_url as string;
    expect(avatarUrl.startsWith('/uploads/avatar-')).toBe(true);
    expect(avatarUrl.endsWith('.png')).toBe(true);

    const row = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    expect(row.avatar_url).toBe(avatarUrl);

    const filePath = path.join(uploadsDir, path.basename(avatarUrl));
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it('头像静态资源可直接访问（200 + image/png）', async () => {
    const row = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    const res = await request(app).get(row.avatar_url);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
  });

  it('立即读取 /auth/me 返回新头像（上传后立即查看 / 多端登录同步）', async () => {
    const row = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.avatar_url).toBe(row.avatar_url);
  });

  it('保存其他资料不会清空头像（刷新后仍为新头像）', async () => {
    const before = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    const res = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: '头像测试用户',
        bio: '更新后的简介',
        website: 'https://example.com',
        location: '广州',
        tokens: 'test-verification-bypass',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.avatar_url).toBe(before.avatar_url);
    const after = await db.get('SELECT avatar_url, bio FROM users WHERE id = ?', USER_ID);
    expect(after.avatar_url).toBe(before.avatar_url);
    expect(after.bio).toBe('更新后的简介');
  });

  it('仅传头像字段的资料请求不会清空昵称与简介', async () => {
    const before = await db.get('SELECT avatar_url, username, bio FROM users WHERE id = ?', USER_ID);
    const res = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatar_url: before.avatar_url, tokens: 'test-verification-bypass' });

    expect(res.status).toBe(200);
    const after = await db.get('SELECT avatar_url, username, bio FROM users WHERE id = ?', USER_ID);
    expect(after.avatar_url).toBe(before.avatar_url);
    expect(after.username).toBe(before.username);
    expect(after.bio).toBe(before.bio);
  });

  it('二次上传替换头像并清理旧文件（清除缓存后重新访问为新图）', async () => {
    const first = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    const res = await uploadAvatar(PNG_BUFFER, 'new-avatar.png');

    expect(res.status).toBe(200);
    const secondUrl = res.body.data.avatar_url as string;
    expect(secondUrl).not.toBe(first.avatar_url);

    const row = await db.get('SELECT avatar_url FROM users WHERE id = ?', USER_ID);
    expect(row.avatar_url).toBe(secondUrl);

    // 旧文件异步删除，等待事件循环完成
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fs.existsSync(path.join(uploadsDir, path.basename(first.avatar_url)))).toBe(false);
    expect((await request(app).get(first.avatar_url)).status).toBe(404);
    expect((await request(app).get(secondUrl)).status).toBe(200);
  });
});

describe('头像上传边界场景', () => {
  it('不支持的格式返回 400 AVATAR_UNSUPPORTED_TYPE', async () => {
    const res = await uploadAvatar(Buffer.from('plain text'), 'note.txt', 'text/plain');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AVATAR_UNSUPPORTED_TYPE');
  });

  it('超过 5MB 返回 413 AVATAR_TOO_LARGE', async () => {
    const big = Buffer.alloc(6 * 1024 * 1024, 1);
    const res = await uploadAvatar(big, 'big.png');

    expect(res.status).toBe(413);
    expect(res.body.code).toBe('AVATAR_TOO_LARGE');
  });

  it('伪造 MIME 的非图片内容返回 400 AVATAR_INVALID_IMAGE', async () => {
    const res = await uploadAvatar(Buffer.from('not an image'), 'fake.png', 'image/png');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('AVATAR_INVALID_IMAGE');
  });

  it('未登录返回 401 且不保留临时文件', async () => {
    const before = fs.readdirSync(uploadsDir).length;
    const res = await request(app)
      .post('/api/auth/me/avatar')
      .field('tokens', 'test-verification-bypass')
      .attach('avatar', PNG_BUFFER, { filename: 'anon.png', contentType: 'image/png' });

    expect(res.status).toBe(401);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fs.readdirSync(uploadsDir).length).toBe(before);
  });
});
