/**
 * @file permissions.test.ts
 * @description 管理后台页面级角色权限判定测试（V4.17.6）。
 *  该判定同时驱动侧边栏菜单过滤与页面渲染门，属权限边界逻辑，
 *  必须与后端 requireRole 的口径保持一致。
 */
import { describe, it, expect } from 'vitest';
import { canAccessPage } from './permissions';
import type { AdminUser } from './types';

type Role = AdminUser['role'];

describe('canAccessPage', () => {
  it('super 可访问任意页面', () => {
    const pages = ['dashboard', 'photos', 'users', 'logs', 'invites', 'site-content', 'forum', 'news'];
    for (const p of pages) {
      expect(canAccessPage('super', p)).toBe(true);
    }
  });

  it('zone_master 可访问审核、申诉、封禁等，但不可访问邀请码与站点内容', () => {
    expect(canAccessPage('zone_master', 'photos')).toBe(true);
    expect(canAccessPage('zone_master', 'appeals')).toBe(true);
    expect(canAccessPage('zone_master', 'bans')).toBe(true);
    expect(canAccessPage('zone_master', 'users')).toBe(false);
    expect(canAccessPage('zone_master', 'invites')).toBe(false);
    expect(canAccessPage('zone_master', 'site-content')).toBe(false);
  });

  it('zone_auditor 仅可访问仪表盘、审核与我的已处理', () => {
    expect(canAccessPage('zone_auditor', 'dashboard')).toBe(true);
    expect(canAccessPage('zone_auditor', 'photos')).toBe(true);
    expect(canAccessPage('zone_auditor', 'my-audits')).toBe(true);
    // 关键：不得访问用户管理、日志、申诉裁决
    expect(canAccessPage('zone_auditor', 'users')).toBe(false);
    expect(canAccessPage('zone_auditor', 'logs')).toBe(false);
    expect(canAccessPage('zone_auditor', 'appeals')).toBe(false);
    expect(canAccessPage('zone_auditor', 'bans')).toBe(false);
  });

  it('forum_moderator 仅可访问论坛治理', () => {
    expect(canAccessPage('forum_moderator', 'forum')).toBe(true);
    // 关键：论坛版主不得进入照片审核、用户管理、申诉
    expect(canAccessPage('forum_moderator', 'photos')).toBe(false);
    expect(canAccessPage('forum_moderator', 'users')).toBe(false);
    expect(canAccessPage('forum_moderator', 'appeals')).toBe(false);
    expect(canAccessPage('forum_moderator', 'dashboard')).toBe(false);
  });

  it('news_editor 可访问新闻、公告与站点内容', () => {
    expect(canAccessPage('news_editor', 'news')).toBe(true);
    expect(canAccessPage('news_editor', 'announcements')).toBe(true);
    expect(canAccessPage('news_editor', 'site-content')).toBe(true);
    // 关键：新闻编辑不得进入照片审核与用户管理
    expect(canAccessPage('news_editor', 'photos')).toBe(false);
    expect(canAccessPage('news_editor', 'users')).toBe(false);
  });

  it('未知角色保守回退为仅允许仪表盘与审核', () => {
    expect(canAccessPage('unknown_role' as Role, 'dashboard')).toBe(true);
    expect(canAccessPage('unknown_role' as Role, 'photos')).toBe(true);
    expect(canAccessPage('unknown_role' as Role, 'users')).toBe(false);
    expect(canAccessPage('unknown_role' as Role, 'invites')).toBe(false);
  });
});
