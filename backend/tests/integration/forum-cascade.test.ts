/**
 * @file forum-cascade.test.ts
 * @description V4.17.10 回归：deleteThreadCascade 级联删除顺序与归档索引清理。
 *
 * 历史缺陷：deleteThreadCascade 先 `DELETE FROM comments`，随后才用
 * `DELETE FROM comment_heat WHERE root_id IN (SELECT id FROM comments ...)` 删热度，
 * 此时子查询恒为空 → comment_heat 永不删除；同时只删了归档 OSS 对象，
 * 没有删 comment_archives 索引行。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';

const dataDir = path.join(__dirname, '../../data');
const dbBase = path.join(dataDir, 'test-forum-cascade.db');

function buildFixture() {
  for (const suffix of ['', '-wal', '-shm']) {
    const p = dbBase + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  const f = new Database(dbBase);
  f.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT NOT NULL, username TEXT, is_active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, email_verified INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE photos (id TEXT PRIMARY KEY, title TEXT NOT NULL, thumbnail_path TEXT NOT NULL, original_url TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE articles (id TEXT PRIMARY KEY, title TEXT NOT NULL, content_path TEXT NOT NULL, author TEXT NOT NULL, published_at TEXT DEFAULT CURRENT_TIMESTAMP, comment_count INTEGER DEFAULT 0);
  `);
  f.prepare('INSERT INTO users (id,email,password_hash,username) VALUES (?,?,?,?)').run('u1', 'u1@e.com', 'h', '用户甲');
  // 预置一张照片，避免 initDb 触发示例照片种子（种子 INSERT 依赖 tags 列，最小夹具未建该列）
  f.prepare("INSERT INTO photos (id,title,thumbnail_path,original_url) VALUES ('p1','t','t','o')").run();
  f.close();
}
buildFixture();

let db: any;
let svc: typeof import('../../src/services/commentService');
let forum: typeof import('../../src/routes/forum');

beforeAll(async () => {
  process.env.DB_PATH = dbBase;
  process.env.NODE_ENV = 'test';
  // authService 在模块加载时读取 JWT_SECRET（V4.17.3 起缺失即抛错），须先于路由导入设置
  process.env.JWT_SECRET = 'test-jwt-secret-for-forum-cascade-suite-0123456789';
  const mod = await import('../../src/db');
  await mod.initDb();
  db = mod.db;
  svc = await import('../../src/services/commentService');
  forum = await import('../../src/routes/forum');
});

const actor = { userId: 'u1', author: '用户甲' };

describe('deleteThreadCascade 级联删除（V4.17.10）', () => {
  it('删除帖子时同时清理 comment_heat 与 comment_archives', async () => {
    const now = new Date().toISOString();
    const threadId = 'cascade-thread-1';

    await db.run(
      `INSERT INTO forum_threads (id,board_id,title,content_md,author_id,author_name,status,is_pinned,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [threadId, 'aviation', '级联删除测试', '正文', 'u1', '用户甲', 'published', 0, now, now]
    );
    await db.run('UPDATE forum_boards SET thread_count = thread_count + 1 WHERE id = ?', ['aviation']);
    const before = await db.get('SELECT thread_count FROM forum_boards WHERE id = ?', ['aviation']);

    // 建 L1 评论（会写入 comment_heat）
    const root = await svc.createComment(
      db,
      { subjectType: 'thread', subjectId: threadId, content: '楼主评论' },
      actor
    );
    const heatBefore = await db.get('SELECT COUNT(*) AS c FROM comment_heat WHERE root_id = ?', [root.id]);
    expect(heatBefore.c).toBe(1);

    // 伪造一条归档索引（历史实现不会删除它）
    await db.run(
      `INSERT INTO comment_archives (root_id, subject_type, subject_id, oss_key, archived_at, root_created_at, reply_count, heat_tier, last_reply_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      ['archive-root-1', 'thread', threadId, 'archives/test-cascade.json', now, now, 0, 'normal', now]
    );

    await forum.deleteThreadCascade(threadId, 'aviation');

    // 关键断言：热度与归档索引都必须被清理
    expect((await db.get('SELECT COUNT(*) AS c FROM comment_heat WHERE root_id = ?', [root.id])).c).toBe(0);
    expect((await db.get('SELECT COUNT(*) AS c FROM comment_archives WHERE subject_id = ?', [threadId])).c).toBe(0);
    // 评论与帖子本身已删除
    expect((await db.get('SELECT COUNT(*) AS c FROM comments WHERE subject_id = ?', [threadId])).c).toBe(0);
    expect((await db.get('SELECT COUNT(*) AS c FROM forum_threads WHERE id = ?', [threadId])).c).toBe(0);
    // 板块计数 -1
    const after = await db.get('SELECT thread_count FROM forum_boards WHERE id = ?', ['aviation']);
    expect(after.thread_count).toBe(before.thread_count - 1);
  });
});
