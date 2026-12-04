/**
 * 管理后台 API 模块
 * 封装后台所有接口请求：鉴权、管理员账户 CRUD、照片审核、用户管理、操作日志与系统统计。
 * token 内存缓存与 localStorage 同步，所有需鉴权接口自动附带 Authorization 头。
 */
import type { LoginResponse, ChangePasswordResponse, AdminUser, AdminPhoto, AdminPhotoDetail, AuditStats, SystemStats, AdminLog, User, Appeal, AppealStatus, Penalty, Announcement, AnnouncementPayload, AdminWarning, ForumBoard, ForumThreadItem, InviteCode, InviteCodePayload, CoreMetrics, UpdatePhotoMetaPayload, PartnerItem, PartnerPayload, RuleFileItem, RuleFilePayload } from './types';

/** 后台接口前缀 */
const API_BASE = '/api/admin';

// 模块级 token 缓存：初始化时从 localStorage 读取，避免每次请求都访问存储
let token: string | null = localStorage.getItem('admin_token');

/**
 * 设置/清除管理员 token
 * 同步更新内存缓存与 localStorage，传 null 表示退出登录。
 * @param newToken 新 token 或 null
 */
export function setAdminToken(newToken: string | null) {
  token = newToken;
  if (newToken) {
    localStorage.setItem('admin_token', newToken);
  } else {
    localStorage.removeItem('admin_token');
  }
}

/** 获取当前内存中的 token（供路由守卫判断登录态使用） */
export function getAdminToken() {
  return token;
}

/**
 * 管理员登录（V2.0.0：全角色单阶段）
 * 密码与 Turnstile 校验通过即签发 token。
 * @param username 用户名
 * @param password 密码
 * @param turnstileToken Turnstile 人机验证令牌（action=admin_login）
 * @returns 登录响应
 */
export async function login(username: string, password: string, turnstileToken: string): Promise<LoginResponse> {
  const response = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, turnstile_token: turnstileToken }),
  });
  return response.json();
}

/**
 * 修改当前管理员密码
 * 改密成功后旧 JWT 立即失效，响应携带新 JWT。
 * @param currentPassword 当前密码
 * @param newPassword 新密码（≥12 位）
 * @param confirmPassword 确认新密码
 * @param turnstileToken Turnstile 令牌（action=admin_change_password）
 */
export async function changeMyPassword(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
  turnstileToken: string
): Promise<ChangePasswordResponse> {
  const response = await fetch(`${API_BASE}/me/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
      turnstile_token: turnstileToken,
    }),
  });
  return response.json();
}

/**
 * 获取当前登录管理员信息
 * 无 token 直接返回失败，避免无意义请求。
 * @returns 管理员信息或失败消息
 */
export async function getCurrentAdmin(): Promise<{ success: boolean; admin?: AdminUser; message?: string }> {
  if (!token) {
    return { success: false, message: '未登录' };
  }
  const response = await fetch(`${API_BASE}/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 创建管理员账户
 * 仅允许创建 zone_master / zone_auditor 角色，super 由后端预置。
 * @param data 新管理员信息
 */
export async function createAdmin(data: {
  username: string;
  password: string;
  email?: string;
  name?: string;
  role: 'zone_master' | 'zone_auditor';
  zone: string;
}): Promise<{ success: boolean; admin?: AdminUser; message?: string }> {
  const response = await fetch(`${API_BASE}/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 查询管理员列表
 * @param role 按角色过滤（可选）
 * @param zone 按分区过滤（可选）
 */
export async function getAdminUsers(role?: string, zone?: string): Promise<{ success: boolean; data?: AdminUser[] }> {
  const params = new URLSearchParams();
  if (role) params.set('role', role);
  if (zone) params.set('zone', zone);
  const response = await fetch(`${API_BASE}/users?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 分区（标签分类）信息 */
export interface Zone {
  id: string;
  name: string;
  name_en: string;
  description: string;
  icon: string;
}

/**
 * 获取分区列表（tag_categories）
 * 用于管理后台创建/编辑管理员时的分区下拉选择
 */
export async function getZones(): Promise<{ success: boolean; data?: Zone[] }> {
  const response = await fetch(`${API_BASE}/zones`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 更新管理员信息
 * 仅支持修改邮箱、姓名、角色、分区、启用状态等字段。
 * @param id 管理员 id
 * @param data 待更新字段
 */
export async function updateAdmin(id: string, data: Partial<Pick<AdminUser, 'email' | 'name' | 'role' | 'zone' | 'is_active'>>): Promise<{ success: boolean; admin?: AdminUser; message?: string }> {
  const response = await fetch(`${API_BASE}/users/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 删除管理员
 * @param id 管理员 id
 */
export async function deleteAdmin(id: string): Promise<{ success: boolean; message?: string }> {
  const response = await fetch(`${API_BASE}/users/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 分页拉取待审核照片（V4.2.0：队列按上传时间正序）
 * 响应附带 next_photo_id（当前分区队列队首照片 ID），前端据此标注「下一张」提示，
 * 仅作软约束提示，不阻断审核员选择其他照片。
 * @param page 页码（默认 1）
 * @param pageSize 每页数量（默认 20）
 */
export async function getPendingPhotos(page = 1, pageSize = 20): Promise<{ success: boolean; data?: AdminPhoto[]; pagination?: { page: number; pageSize: number; total: number }; next_photo_id?: string | null; message?: string }> {
  const response = await fetch(`${API_BASE}/photos/pending?page=${page}&pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 获取照片详情（管理员专用）
 * 返回完整照片信息：EXIF元数据、用户填写的数据、水印配置等
 * @param id 照片 id
 */
export async function getPhotoDetail(id: string): Promise<{ success: boolean; data?: AdminPhotoDetail; message?: string }> {
  const response = await fetch(`${API_BASE}/photos/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 通过照片审核
 * V4.16.0：可同步设为精品图（featured=true），后端校验上传者推荐意愿。
 * @param id 照片 id
 * @param featured 是否同时设为精品图
 */
export async function approvePhoto(
  id: string,
  featured = false,
): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/photos/${id}/approve`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ featured }),
  });
  return response.json();
}

/**
 * 更新照片审核信息（V4.10.0）
 * 仅提交需要修改的字段：注册号、拍摄地点文本、经纬度（成对）。
 * @param id 照片 id
 * @param payload 待更新字段
 */
export async function updatePhotoMeta(
  id: string,
  payload: UpdatePhotoMetaPayload
): Promise<{ success: boolean; data?: AdminPhotoDetail; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/photos/${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return response.json();
}

/**
 * 拒绝照片审核
 * @param id 照片 id
 * @param reason 拒绝原因（可选）
 */
export async function rejectPhoto(id: string, reason?: string): Promise<{ success: boolean; message?: string }> {
  const response = await fetch(`${API_BASE}/photos/${id}/reject`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return response.json();
}

/** 获取照片审核分布统计（待审核 / 已通过 / 已拒绝） */
export async function getPhotoStats(): Promise<{ success: boolean; data?: AuditStats }> {
  const response = await fetch(`${API_BASE}/photos/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 召回照片（V4.0.0）
 * 窗口内静默召回无需 reason；超窗召回必须携带 reason（缺失时后端返回 400 REASON_REQUIRED）。
 * 已确认热门图片返回 400 HOT_NOT_RECALLABLE。
 * @param id 照片 id
 * @param reason 召回原因（超窗必填）
 */
export async function recallPhoto(id: string, reason?: string): Promise<{ success: boolean; message?: string; code?: string; data?: { silent: boolean } }> {
  const response = await fetch(`${API_BASE}/photos/${id}/recall`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(reason ? { reason } : {}),
  });
  return response.json();
}

/**
 * 确认照片为热门（V4.0.0，V4.12.0 增加时效）
 * 写入 is_hot_confirmed=1 与 hot_expires_at 并通知所有者；重复确认幂等返回。
 * @param id 照片 id
 * @param days 热门时长（10/15/30/60/120/360 天，默认 30）
 */
export async function confirmPhotoHot(
  id: string,
  days = 30,
): Promise<{ success: boolean; message?: string; data?: { is_hot_confirmed: number; hot_expires_at?: string | null } }> {
  const response = await fetch(`${API_BASE}/photos/${id}/hot`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ days }),
  });
  return response.json();
}

/**
 * 设置 / 取消精品图（V4.16.0）
 * 仅已通过审核且上传者勾选推荐意愿的作品可设为精品图。
 * @param id 照片 id
 * @param featured true=设为精品图，false=取消
 */
export async function setPhotoFeatured(
  id: string,
  featured: boolean,
): Promise<{
  success: boolean;
  message?: string;
  code?: string;
  data?: { is_featured: number; featured_at?: string | null };
}> {
  const response = await fetch(`${API_BASE}/photos/${id}/featured`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ featured }),
  });
  return response.json();
}

/**
 * 审核端删除已过审照片（V4.12.0，PRD 7.2）
 * 仅 approved 可删；未过审返回 409 PHOTO_NOT_DELETABLE。
 * @param id 照片 id
 */
export async function deleteAdminPhoto(
  id: string,
): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/photos/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 将照片分配给指定审核员（V4.0.0）
 * @param id 照片 id
 * @param assigneeId 审核员管理员 ID（须为启用状态的 zone_auditor / zone_master）
 */
export async function assignPhoto(id: string, assigneeId: string): Promise<{ success: boolean; message?: string; data?: { assigned_to: string; assignee_name: string } }> {
  const response = await fetch(`${API_BASE}/photos/${id}/assign`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assignee_id: assigneeId }),
  });
  return response.json();
}

/**
 * 我的已处理列表（V4.0.0）：当前管理员经手（reviewed_by=自己）的照片，分页 + 状态筛选。
 * @param page 页码
 * @param pageSize 每页数量
 * @param status 可选状态过滤（pending/approved/rejected）
 */
export async function getMyAudits(page = 1, pageSize = 20, status?: string): Promise<{ success: boolean; data?: AdminPhoto[]; pagination?: { page: number; pageSize: number; total: number }; message?: string }> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status) params.set('status', status);
  const response = await fetch(`${API_BASE}/my-audits?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 申诉列表（V4.0.0）：联照片标题与申诉人用户名，pending 优先展示。
 * @param status 可选状态过滤（pending/approved/rejected/withdrawn）
 * @param page 页码
 * @param pageSize 每页数量
 */
export async function getAppeals(status?: AppealStatus, page = 1, pageSize = 20): Promise<{ success: boolean; data?: Appeal[]; pagination?: { page: number; pageSize: number; total: number }; message?: string }> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status) params.set('status', status);
  const response = await fetch(`${API_BASE}/appeals?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 申诉裁决（V4.0.0 / V4.1.2-beta.3）：approve 恢复照片为 approved，reject 维持 rejected；
 * 答复必填，双向回执通知。reviewer_fault 判定原审核员有责时（mistake/violation），
 * 后端强制按 approve 处理并写入处分记录（admin_warnings）。
 * @param id 申诉 id
 * @param decision 裁决结论
 * @param response 裁决答复（必填）
 * @param reviewerFault 审核员责任判定：none（默认）/ mistake（审核失误）/ violation（审核违规）
 */
export async function decideAppeal(
  id: string,
  decision: 'approve' | 'reject',
  response: string,
  reviewerFault: 'none' | 'mistake' | 'violation' = 'none'
): Promise<{ success: boolean; message?: string; data?: { appeal_id: string; status: string; reviewer_fault?: string } }> {
  const res = await fetch(`${API_BASE}/appeals/${id}/decide`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, response, reviewer_fault: reviewerFault }),
  });
  return res.json();
}

/**
 * 审核员处分记录（V4.1.2-beta.3，仅 super）
 * 由申诉裁决判定审核员有责时自动写入：severity=warning（审核失误）/ penalty（审核违规）。
 * @param page 页码
 * @param pageSize 每页数量
 */
export async function getAdminWarnings(page = 1, pageSize = 20): Promise<{ success: boolean; data?: AdminWarning[]; pagination?: { page: number; pageSize: number; total: number }; message?: string }> {
  const response = await fetch(`${API_BASE}/warnings?page=${page}&pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

// ============================================================================
// 论坛治理（V4.3.0：板块 CRUD / 帖子置顶与删除，角色门 super/zone_master/forum_moderator）
// ============================================================================

/** 获取论坛板块列表（含停用板块） */
export async function getAdminForumBoards(): Promise<{ success: boolean; data?: ForumBoard[]; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/boards`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 创建板块（白名单收敛：仅允许航空/铁路/公路三大基础板块）。
 * 名称不在白名单返回 400 BOARD_LIMITED；已存在幂等返回 200（data.existed=true）。
 * @param name 板块名称
 */
export async function createForumBoard(name: string): Promise<{ success: boolean; data?: { id: string; name: string; existed: boolean }; code?: string; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/boards`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return response.json();
}

/**
 * 更新板块（名称/描述/图标/排序/启停，COALESCE 语义：仅传入字段生效）
 * @param id 板块 id
 * @param patch 待更新字段
 */
export async function updateForumBoard(
  id: string,
  patch: Partial<Pick<ForumBoard, 'name' | 'description' | 'icon' | 'sort_order' | 'is_active'>>
): Promise<{ success: boolean; code?: string; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/boards/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return response.json();
}

/**
 * 删除板块：三大基础板块返回 400 BOARD_PROTECTED；其余板块下有帖子返回 409
 * @param id 板块 id
 */
export async function deleteForumBoard(id: string): Promise<{ success: boolean; code?: string; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/boards/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 帖子置顶切换
 * @param id 帖子 id
 */
export async function togglePinThread(id: string): Promise<{ success: boolean; data?: { is_pinned: number }; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/threads/${id}/pin`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 管理员删除帖子（级联删除评论等关联数据），需管理员人机验证门
 * @param id 帖子 id
 */
export async function deleteForumThread(id: string): Promise<{ success: boolean; code?: string; message?: string }> {
  const response = await fetch(`${API_BASE}/forum/threads/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 帖子列表（复用公开接口 GET /api/forum/threads，无需鉴权）
 * @param params 板块筛选 / 排序 / 分页
 */
export async function getForumThreads(params: { board_id?: string; sort?: 'latest' | 'hot'; page?: number; page_size?: number } = {}): Promise<{ success: boolean; data?: { items: ForumThreadItem[]; total: number; page: number; page_size: number }; message?: string }> {
  const sp = new URLSearchParams();
  if (params.board_id) sp.set('board_id', params.board_id);
  if (params.sort) sp.set('sort', params.sort);
  sp.set('page', String(params.page ?? 1));
  sp.set('page_size', String(params.page_size ?? 20));
  const response = await fetch(`/api/forum/threads?${sp.toString()}`);
  return response.json();
}


/**
 * 对用户实施三级处罚（V4.1.0，高危操作需人机验证门）
 * 一级=警告（仅留痕）；二级=功能封禁（capabilities 非空子集 + days 30~360）；
 * 三级=账号封禁（days 可选，缺省永久）。处罚自动推送通知。
 * @param id 用户 id
 * @param level 处罚级别 1|2|3
 * @param reason 处罚原因（必填 ≤500 字）
 * @param capabilities 二级必填：封禁能力数组（upload/comment/forum_post/download 子集）
 * @param days 二级必填 30~360；三级可选（缺省永久）
 */
export async function penalizeUser(
  id: string,
  level: 1 | 2 | 3,
  reason: string,
  capabilities?: string[],
  days?: number
): Promise<{ success: boolean; message?: string; code?: string; data?: Penalty }> {
  const response = await fetch(`${API_BASE}/users/${id}/penalty`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      level,
      reason,
      ...(level === 2 ? { capabilities } : {}),
      ...(level === 2 || (level === 3 && days !== undefined) ? { days } : {}),
    }),
  });
  return response.json();
}

/**
 * 撤销/解除处罚（V4.1.0）
 * L1 撤销仅 super；L2/L3 解除需 super/zone_master（其余 403 BAN_MANAGE_DENIED）。
 * @param id 处罚记录 id
 */
export async function revokePenalty(id: string): Promise<{ success: boolean; message?: string; code?: string; data?: { id: string; level: number; revoked_at: string } }> {
  const response = await fetch(`${API_BASE}/penalties/${id}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 查询指定用户的处罚历史（V4.0.0；V4.1.0 返回三级字段与撤销留痕）
 * @param id 用户 id
 */
export async function getUserPenalties(id: string): Promise<{ success: boolean; data?: Penalty[]; message?: string }> {
  const response = await fetch(`${API_BASE}/users/${id}/penalties`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 分页查询普通用户
 * @param page 页码
 * @param pageSize 每页数量
 * @param keyword 搜索关键字（用户名或邮箱，可选）
 */
export async function getUsers(page = 1, pageSize = 20, keyword = ''): Promise<{ success: boolean; data?: User[]; pagination?: { page: number; pageSize: number; total: number } }> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (keyword) params.set('keyword', keyword);
  const response = await fetch(`${API_BASE}/users/list?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 切换用户启用/禁用状态
 * @param id 用户 id
 */
export async function toggleUser(id: string): Promise<{ success: boolean; message?: string; data?: { is_active: number } }> {
  const response = await fetch(`${API_BASE}/users/${id}/toggle`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 更新用户功能权限（V1.7.0；V4.1.0 扩展至七项）
 * @param id 用户 id
 * @param perms 待变更的权限字段（仅传需变更项，0/1）
 */
export async function updateUserPermissions(
  id: string,
  perms: Partial<{ can_upload: number; can_view: number; can_download: number; can_like: number; can_comment: number; can_forum_post: number; can_ban_manage: number }>
): Promise<{ success: boolean; message?: string; code?: string; data?: Pick<User, 'can_upload' | 'can_view' | 'can_download' | 'can_like' | 'can_comment' | 'can_forum_post' | 'can_ban_manage'> }> {
  const response = await fetch(`${API_BASE}/users/${id}/permissions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(perms),
  });
  return response.json();
}

/**
 * 超管重置用户邮箱（V2.0.0：PUT /users/:id/email）
 * 写入新邮箱并置 email_verified=0，用户下次登录时通过邮箱验证码完成确权。
 * @param id 用户 id
 * @param email 新邮箱地址
 * @param turnstileToken Turnstile 令牌（action=update_user_email）
 */
export async function updateUserEmail(
  id: string,
  email: string,
  turnstileToken: string
): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/users/${id}/email`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ email, turnstile_token: turnstileToken }),
  });
  return response.json();
}

/**
 * 高权限强制修改用户昵称（V4.12.0，PRD 4.4；仅 super）
 * 不受用户年度 3 次限制，操作留痕。
 * @param id 用户 id
 * @param username 新昵称（2-32 字符）
 */
export async function forceRenameUser(
  id: string,
  username: string,
): Promise<{ success: boolean; message?: string; code?: string; data?: { username: string } }> {
  const response = await fetch(`${API_BASE}/users/${id}/username`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ username }),
  });
  return response.json();
}

/**
 * 分页拉取管理员操作日志
 * @param page 页码（默认 1）
 * @param pageSize 每页数量（默认 50）
 */
export async function getLogs(page = 1, pageSize = 50): Promise<{ success: boolean; data?: AdminLog[]; pagination?: { page: number; pageSize: number; total: number } }> {
  const response = await fetch(`${API_BASE}/logs?page=${page}&pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 获取系统总览统计（用户数、照片数、今日上传数、待审核数） */
export async function getStats(): Promise<{ success: boolean; data?: SystemStats; partial_error?: string }> {
  const response = await fetch(`${API_BASE}/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 仪表盘健康检查（V1.5.0 新增）
 * 检查关键数据一致性，返回 healthy 状态与 issues 列表
 */
export async function getDashboardHealth(): Promise<{ success: boolean; data?: import('./types').DashboardHealth }> {
  const response = await fetch(`${API_BASE}/dashboard/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 核心链路实时指标（V4.9.0）：注册/上传成功率与延迟分位、CPU/RSS、告警与降级状态
 * @returns ApiResponse<CoreMetrics>
 */
export async function getCoreMetrics(): Promise<{ success: boolean; data?: CoreMetrics; message?: string }> {
  const response = await fetch(`${API_BASE}/metrics`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 查询管理员当前人机验证状态（V1.8.0）
 * @returns verified 是否处于有效验证状态及到期时间
 */
export async function getAdminVerificationStatus(): Promise<{ success: boolean; data?: { verified: boolean; verified_at?: string; expires_at?: string } }> {
  const response = await fetch(`${API_BASE}/verification/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 提交管理员人机验证（V1.8.0）
 * 完成 Turnstile 挑战后调用，建立 168 小时管理员验证状态（绑定 IP）。
 * @param turnstileToken Turnstile 一次性令牌
 */
export async function submitAdminVerification(turnstileToken: string): Promise<{ success: boolean; message?: string }> {
  const response = await fetch(`${API_BASE}/verification/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'admin_user_admin', turnstile_token: turnstileToken }),
  });
  return response.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 新闻管理（V4.0.0）：仅 super / news_editor 角色可访问（后端 requireRole 门禁）
// ═══════════════════════════════════════════════════════════════════════════

/** 新闻管理列表项（GET /news 联表字段） */
export interface AdminNewsItem {
  id: string;
  title: string;
  excerpt: string;
  /** 作者（创建新闻的管理员名） */
  author: string;
  published_at: string;
  /** 板块 id（首批固定 aviation） */
  board_id: string;
  /** 配图数量 */
  image_count: number;
}

/** 新闻管理列表响应 data */
export interface AdminNewsListData {
  items: AdminNewsItem[];
  total: number;
  page: number;
  page_size: number;
}

/** 新闻配图载荷项：photo_id 必须为已审核通过的照片，授权确认必须为 true */
export interface NewsImagePayload {
  photo_id: string;
  authorization_confirmed: boolean;
}

/** 新闻创建/编辑请求体（PUT 为全删全插语义，images 每次传完整数组） */
export interface NewsSavePayload {
  title: string;
  content: string;
  board_id: string;
  images: NewsImagePayload[];
}

/**
 * 分页拉取新闻管理列表（按发布时间倒序）
 * @param page 页码（默认 1）
 * @param pageSize 每页数量（默认 20，上限 50）
 */
export async function getAdminNewsList(page = 1, pageSize = 20): Promise<{ success: boolean; data?: AdminNewsListData; message?: string }> {
  const response = await fetch(`${API_BASE}/news?page=${page}&page_size=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 创建新闻（V4.0.0）
 * @param data 标题/正文/板块/配图（每张须 authorization_confirmed=true）
 * @returns 成功时 data.id 为新新闻 id；失败携带 code（TITLE_INVALID/CONTENT_REQUIRED/BOARD_NOT_ALLOWED/IMAGES_REQUIRED/AUTHORIZATION_REQUIRED/PHOTO_INVALID）
 */
export async function createNews(data: NewsSavePayload): Promise<{ success: boolean; data?: { id: string }; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/news`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 编辑新闻（V4.0.0）：配图全删全插，images 每次传完整数组
 * @param id 新闻 id
 * @param data 同创建请求体
 */
export async function updateNews(id: string, data: NewsSavePayload): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/news/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 删除新闻（硬删，news_images 级联清理）
 * @param id 新闻 id
 */
export async function deleteNews(id: string): Promise<{ success: boolean; message?: string }> {
  const response = await fetch(`${API_BASE}/news/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 公告管理（V4.1.0）：仅 super / news_editor 角色可访问（后端专属门禁）
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 公告管理列表（含已下线，按创建时间倒序）
 * @param page 页码（默认 1）
 * @param pageSize 每页数量（默认 20，上限 50）
 */
export async function getAnnouncements(page = 1, pageSize = 20): Promise<{ success: boolean; data?: { items: Announcement[]; total: number; page: number; page_size: number }; message?: string }> {
  const response = await fetch(`${API_BASE}/announcements?page=${page}&page_size=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 创建公告（创建即上线，下线走 toggle）
 * @param data 标题（≤100 字必填）/ 正文（≤5000 字必填）/ 封面 URL（可选 http(s) ≤500）
 * @returns 失败携带 code（ANNOUNCEMENT_FIELDS_INVALID / ANNOUNCEMENT_DENIED）
 */
export async function createAnnouncement(data: AnnouncementPayload): Promise<{ success: boolean; data?: { id: string }; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/announcements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 编辑公告（同创建校验）
 * @param id 公告 id
 * @param data 同创建请求体
 */
export async function updateAnnouncement(id: string, data: AnnouncementPayload): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/announcements/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 公告上线/下线切换
 * @param id 公告 id
 * @returns data.is_active 为切换后的新状态
 */
export async function toggleAnnouncement(id: string): Promise<{ success: boolean; data?: { is_active: number }; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/announcements/${id}/toggle`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 删除公告（硬删，删除前页面侧须二次确认）
 * @param id 公告 id
 */
export async function deleteAnnouncement(id: string): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/announcements/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

// ═══════════════════════════════════════════════════════════════════════════
// 邀请码管理（V4.7.0）：仅 super 角色可访问（后端 requireRole 门禁）
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 邀请码分页列表
 * @param page 页码（默认 1）
 * @param pageSize 每页数量（默认 20，上限 100）
 * @param keyword 搜索关键字（匹配 code / title / airline）
 */
export async function getInviteCodes(
  page = 1,
  pageSize = 20,
  keyword = ''
): Promise<{ success: boolean; data?: { items: InviteCode[]; total: number; page: number; page_size: number }; message?: string }> {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (keyword) params.set('keyword', keyword);
  const response = await fetch(`${API_BASE}/invites?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/**
 * 创建邀请码（code 留空由服务端自动生成）
 * @param data 称号（必填）/ 航司 / 可用次数 / 到期时间 / 备注
 */
export async function createInviteCode(
  data: InviteCodePayload
): Promise<{ success: boolean; data?: InviteCode; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/invites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 更新邀请码（仅传入字段生效；max_uses 不得低于已用次数）
 * @param id 邀请码 id
 * @param data 待更新字段
 */
export async function updateInviteCode(
  id: string,
  data: InviteCodePayload
): Promise<{ success: boolean; data?: InviteCode; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/invites/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/**
 * 删除邀请码（仅未被使用的码；已使用返回 409 INVITE_CODE_IN_USE）
 * @param id 邀请码 id
 */
export async function deleteInviteCode(id: string): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${API_BASE}/invites/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}
// ═══════════════════════════════════════════════════════════════════════════
// 站点内容管理（V4.15.0，Q13/Q14）：合作伙伴与规则文件，仅 super / news_editor
// ═══════════════════════════════════════════════════════════════════════════

/** 站点内容管理接口前缀 */
const SITE_CONTENT_BASE = '/api/admin/site-content';

/** 获取合作伙伴管理列表（含已下线） */
export async function getAdminPartners(): Promise<{ success: boolean; data?: PartnerItem[]; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/partners`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 新建合作伙伴 */
export async function createPartner(data: PartnerPayload): Promise<{ success: boolean; data?: { id: string }; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/partners`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/** 编辑合作伙伴 */
export async function updatePartner(id: string, data: PartnerPayload): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/partners/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/** 合作伙伴上线/下线 */
export async function togglePartner(id: string): Promise<{ success: boolean; data?: { is_active: number }; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/partners/${id}/toggle`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 删除合作伙伴 */
export async function deletePartner(id: string): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/partners/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 获取规则文件管理列表（含已下线） */
export async function getAdminRuleFiles(): Promise<{ success: boolean; data?: RuleFileItem[]; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/rule-files`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 新建规则文件 */
export async function createRuleFile(data: RuleFilePayload): Promise<{ success: boolean; data?: { id: string }; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/rule-files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/** 编辑规则文件 */
export async function updateRuleFile(id: string, data: RuleFilePayload): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/rule-files/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  });
  return response.json();
}

/** 规则文件上线/下线（下线即撤销前端链接） */
export async function toggleRuleFile(id: string): Promise<{ success: boolean; data?: { is_active: number }; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/rule-files/${id}/toggle`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

/** 删除规则文件 */
export async function deleteRuleFile(id: string): Promise<{ success: boolean; message?: string; code?: string }> {
  const response = await fetch(`${SITE_CONTENT_BASE}/rule-files/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}
