/**
 * @file 精品图机制集成测试（V4.16.0）
 * @description
 *  覆盖：
 *  1. 公开 GET /api/photos/featured 优先返回精品图，无精品图时回退综合热度最高；
 *  2. 管理端 PUT /api/photos/:id/featured 的审核状态、用户推荐意愿、分区权限校验；
 *  3. 审核通过时可同步设为精品图，未勾选意愿时拒绝。
 */

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';

let app: express.Application;
let db: any;
let superAdminToken: string;
let zoneAuditorToken: string;

const SUPER_ADMIN_ID = 'featured-super-admin';
const ZONE_AUDITOR_ID = 'featured-zone-auditor';
const ZONE = 'aviation';
const OTHER_ZONE_CATEGORY = 'railway';

beforeAll(async () => {
  const testDbPath = path.join(__dirname, '../../data/test-featured-database.db');
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  process.env.DB_PATH = testDbPath;

  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
  process.env.ADMIN_JWT_SECRET = 'test-admin-jwt-secret-0123456789abcdef';
  process.env.TURNSTILE_SECRET = 'test-turnstile-secret';
  process.env.TURNSTILE_HOSTNAMES = 'localhost,127.0.0.1';
  process.env.TEST_BYPASS_TOKEN = 'test-verification-bypass';

  const dbModule = await import('../../src/db');
  await dbModule.initDb();
  db = dbModule.db;

  const bcrypt = (await import('bcrypt')).default;
  const superHash = await bcrypt.hash('Admin123456', 10);
  await db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, 'featuredsuper', ?, '精品图超管', 'super', NULL, 1, 0, 0, datetime('now'), datetime('now'))`,
    SUPER_ADMIN_ID,
    superHash
  );
  const auditorHash = await bcrypt.hash('Auditor123456', 10);
  await db.run(
    `INSERT OR REPLACE INTO admin_users (id, username, password_hash, name, role, zone, is_active, must_change_password, token_version, created_at, updated_at)
     VALUES (?, 'featuredauditor', ?, '精品图分区审核', 'zone_auditor', ?, 1, 0, 0, datetime('now'), datetime('now'))`,
    ZONE_AUDITOR_ID,
    auditorHash,
    ZONE
  );

  // 测试照片：两张精品图、两张热度图、待审图、无意愿已过审图、跨分区已过审图
  const now = new Date().toISOString();
  const insert = `INSERT OR REPLACE INTO photos
    (id, title, thumbnail_path, original_url, status, category, is_hot, is_featured, featured_at, views, likes, tags, created_at)
    VALUES (?, ?, 't', 'o', ?, ?, ?, ?, ?, ?, ?, '["精品图测试"]', ?)`;
  await db.run(insert, 'feat-old', '精品图旧', 'approved', 'aviation', 1, 1, '2026-01-01T00:00:00.000Z', 0, 0, now);
  await db.run(insert, 'feat-new', '精品图新', 'approved', 'aviation', 1, 1, '2026-02-01T00:00:00.000Z', 0, 0, now);
  await db.run(insert, 'heat-top', '热度最高', 'approved', 'aviation', 0, 0, null, 100, 60, now);
  await db.run(insert, 'heat-second', '热度第二', 'approved', 'aviation', 0, 0, null, 200, 10, now);
  await db.run(insert, 'featured-pending', '待审精品候选', 'pending', 'aviation', 1, 0, null, 0, 0, now);
  await db.run(insert, 'featured-no-consent', '无意愿已过审', 'approved', 'aviation', 0, 0, null, 0, 0, now);
  await db.run(insert, 'featured-consent', '有意愿已过审', 'approved', 'aviation', 1, 0, null, 0, 0, now);
  await db.run(insert, 'featured-other-zone', '跨分区待审', 'pending', OTHER_ZONE_CATEGORY, 1, 0, null, 0, 0, now);

  const photoRoutes = (await import('../../src/routes/photos')).default;
  const adminRoutes = (await import('../../src/routes/admin')).default;

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    req.body.tokens = 'test-verification-bypass';
    next();
  });
  app.use('/api/photos', photoRoutes);
  app.use('/api/admin', adminRoutes);

  const superLogin = await request(app)
    .post('/api/admin/login')
    .send({ username: 'featuredsuper', password: 'Admin123456' });
  expect(superLogin.status).toBe(200);
  superAdminToken = superLogin.body.token as string;

  const auditorLogin = await request(app)
    .post('/api/admin/login')
    .send({ username: 'featuredauditor', password: 'Auditor123456' });
  expect(auditorLogin.status).toBe(200);
  zoneAuditorToken = auditorLogin.body.token as string;
});

describe('GET /api/photos/featured', () => {
  it('存在精品图时仅返回精品图，并按设置时间倒序', async () => {
    const res = await request(app).get('/api/photos/featured').query({ limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.meta?.fallback).toBe(false);
    const ids = res.body.data.map((item: any) => item.id);
    expect(ids).toEqual(['feat-new', 'feat-old']);
    expect(res.body.data[0].is_featured).toBe(1);
  });

  it('图库无精品图时回退为综合热度最高作品', async () => {
    await db.run('UPDATE photos SET is_featured = 0, featured_at = NULL');
    // 排除演示种子照片的高热度干扰，仅比较测试数据
    await db.run("UPDATE photos SET views = 0, likes = 0 WHERE id NOT IN ('heat-top', 'heat-second')");
    const res = await request(app).get('/api/photos/featured').query({ limit: 3 });

    expect(res.status).toBe(200);
    expect(res.body.meta?.fallback).toBe(true);
    const ids = res.body.data.map((item: any) => item.id);
    // 热度 = views + likes * 3：heat-top 100+180=280，heat-second 200+30=230
    expect(ids[0]).toBe('heat-top');
    expect(ids[1]).toBe('heat-second');
    expect(res.body.data.every((item: any) => item.is_featured === 0)).toBe(true);
  });
});

describe('PUT /api/admin/photos/:id/featured', () => {
  it('未勾选推荐意愿的作品不可设为精品图', async () => {
    const res = await request(app)
      .put('/api/admin/photos/featured-no-consent/featured')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: true });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('FEATURED_CONSENT_REQUIRED');
  });

  it('待审核作品不可设为精品图', async () => {
    const res = await request(app)
      .put('/api/admin/photos/featured-pending/featured')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: true });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PHOTO_NOT_APPROVED');
  });

  it('分区审核员不可操作其他分区作品', async () => {
    const res = await request(app)
      .put('/api/admin/photos/featured-other-zone/featured')
      .set('Authorization', `Bearer ${zoneAuditorToken}`)
      .send({ featured: true });

    expect(res.status).toBe(403);
  });

  it('可设置并取消精品图，落库时间同步维护', async () => {
    const setRes = await request(app)
      .put('/api/admin/photos/featured-consent/featured')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: true });

    expect(setRes.status).toBe(200);
    expect(setRes.body.data.is_featured).toBe(1);
    const setRow = await db.get('SELECT is_featured, featured_at FROM photos WHERE id = ?', ['featured-consent']);
    expect(setRow.is_featured).toBe(1);
    expect(setRow.featured_at).toBeTruthy();

    const unsetRes = await request(app)
      .put('/api/admin/photos/featured-consent/featured')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: false });

    expect(unsetRes.status).toBe(200);
    expect(unsetRes.body.data.is_featured).toBe(0);
    const unsetRow = await db.get('SELECT is_featured, featured_at FROM photos WHERE id = ?', ['featured-consent']);
    expect(unsetRow.is_featured).toBe(0);
    expect(unsetRow.featured_at).toBeNull();
  });
});

describe('PUT /api/admin/photos/:id/approve 同步设置精品图', () => {
  it('有意愿的待审作品可在通过时同步设为精品图', async () => {
    const res = await request(app)
      .put('/api/admin/photos/featured-pending/approve')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: true });

    expect(res.status).toBe(200);
    const row = await db.get('SELECT status, is_featured, featured_at FROM photos WHERE id = ?', ['featured-pending']);
    expect(row.status).toBe('approved');
    expect(row.is_featured).toBe(1);
    expect(row.featured_at).toBeTruthy();
  });

  it('无意愿的待审作品通过时设置精品图应拒绝且状态不变', async () => {
    await db.run(
      `INSERT OR REPLACE INTO photos
       (id, title, thumbnail_path, original_url, status, category, is_hot, is_featured, views, likes, created_at)
       VALUES ('featured-pending-no-consent', '待审无意愿', 't', 'o', 'pending', 'aviation', 0, 0, 0, 0, ?)`,
      [new Date().toISOString()]
    );

    const res = await request(app)
      .put('/api/admin/photos/featured-pending-no-consent/approve')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ featured: true });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('FEATURED_CONSENT_REQUIRED');
    const row = await db.get('SELECT status, is_featured FROM photos WHERE id = ?', ['featured-pending-no-consent']);
    expect(row.status).toBe('pending');
    expect(row.is_featured).toBe(0);
  });
});
