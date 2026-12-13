/**
 * @file 管理后台页面级角色权限判定（V4.17.6）
 * @description
 *  收敛为单一事实来源，供侧边栏菜单过滤（Layout）与页面渲染门（AdminApp）共用。
 *
 *  背景：此前该判定只存在于 `Layout.tsx` 内部，仅用于**隐藏菜单项**。
 *  低权限角色手动输入 URL（如 zone_auditor 访问 /admin/users）时，
 *  页面仍会照常渲染，随后接口返回 403，表现为表格空白或永久「加载中」，
 *  用户完全不知道是没有权限。后端始终是最终防线，这里只负责给出明确提示。
 *
 *  注意：本函数仅影响**前端展示**，任何安全边界都必须由后端角色校验保证。
 */
import type { AdminUser } from './types';

/** 管理员角色（取自 AdminUser，避免类型重复定义） */
type AdminRole = AdminUser['role'];

/** 各角色可访问的页面标识（super 恒为全部） */
const ROLE_PAGES: Record<Exclude<AdminRole, 'super'>, string[]> = {
  // 分区主管：审核 + 申诉裁决 + 我的已处理 + 管理员 + 日志 + 封禁
  zone_master: ['dashboard', 'photos', 'appeals', 'my-audits', 'admins', 'logs', 'bans'],
  // 分区审核员：审核 + 我的已处理
  zone_auditor: ['dashboard', 'photos', 'my-audits'],
  // 论坛版主：仅论坛治理
  forum_moderator: ['forum'],
  // 新闻编辑：新闻 + 公告 + 站点内容
  news_editor: ['news', 'announcements', 'site-content'],
};

/**
 * 判断指定角色是否可访问某个后台页面。
 *
 * @param role 当前管理员角色
 * @param page 页面标识（如 'photos'、'users'）
 * @returns 是否可访问
 */
export function canAccessPage(role: AdminRole, page: string): boolean {
  if (role === 'super') return true;
  const allowed = ROLE_PAGES[role as Exclude<AdminRole, 'super'>];
  // 未知角色：保守回退为只允许仪表盘与审核
  if (!allowed) return ['dashboard', 'photos'].includes(page);
  return allowed.includes(page);
}
