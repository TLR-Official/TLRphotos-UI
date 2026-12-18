/**
 * 用户管理页
 * 分页展示普通用户列表，支持按用户名或邮箱搜索、启用/禁用、
 * 精细化功能权限控制（V4.1.0 扩展至七项）。
 * 所有高危操作挂管理员人机验证门，操作有 loading 态防重复点击。
 * V4.1.0：处罚职能收敛至「用户封禁管理」页（/admin/bans）——
 * 移除一级/二级处罚对话框、直接封禁/解封按钮与处罚历史弹窗，
 * 行操作改为「处罚管理」跳转；权限弹窗新增评论/论坛发帖/封禁管理三项；
 * 列表行展示归属省份（region）与限时封禁解禁时间（banned_until）。
 */
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, User, ToggleLeft, ToggleRight, ChevronLeft, ChevronRight, Settings, X, Gavel, MapPin, PenLine } from 'lucide-react';
import { getUsers, toggleUser, updateUserPermissions, submitAdminVerification, forceRenameUser } from './api';
import { useHumanVerification } from '../shared/useHumanVerification';
import { UserTitleBadge } from '../shared/UserTitleBadge';
import type { AdminUser as CurrentAdmin, User as AdminUser } from './types';

/** 权限弹窗中七项功能权限的配置（label + 字段 key + 说明） */
const PERMISSION_FIELDS: { key: 'can_upload' | 'can_view' | 'can_download' | 'can_like' | 'can_comment' | 'can_forum_post' | 'can_ban_manage'; label: string; desc: string }[] = [
  { key: 'can_upload', label: '上传图片', desc: '禁止后用户无法上传新照片' },
  { key: 'can_view', label: '查看图片', desc: '禁止后登录态无法查看图片详情（匿名仍可公开浏览）' },
  { key: 'can_download', label: '下载图片', desc: '禁止后无法下载图片（下载需登录）' },
  { key: 'can_like', label: '点赞', desc: '禁止后无法点赞或取消点赞' },
  { key: 'can_comment', label: '发表评论', desc: '禁止后无法发表照片评论与帖子回复（V4.1.0 新增）' },
  { key: 'can_forum_post', label: '论坛发帖', desc: '禁止后无法在论坛发布新帖（V4.1.0 新增）' },
  { key: 'can_ban_manage', label: '封禁管理权限项', desc: '封禁管理能力标记，仅存储与展示（V4.1.0 新增）' },
];

/**
 * 用户管理页组件
 * @param currentAdmin 当前登录管理员（仅 super 展示强制改昵称入口）
 * @returns 加载态 / 用户表格 + 搜索框 + 分页 + 权限弹窗 JSX
 */
export function UsersPage({ currentAdmin }: { currentAdmin?: CurrentAdmin | null }) {
  const navigate = useNavigate();
  const [users, setUsers] = useState<AdminUser[]>([]);
  // V1.8.0：人机验证门（禁用切换与权限变更为高危管理操作，走管理员验证接口）
  const { guard: verificationGuard, modal: verificationModal } = useHumanVerification({
    description: '禁用切换与权限变更为高危管理操作，需完成人机验证。验证通过后 7 天内同一网络环境下无需重复验证。',
    submitFn: submitAdminVerification,
  });
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [keyword, setKeyword] = useState('');
  // V4.10.0：搜索关键词防抖值，避免每敲一个字符就发一次请求
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [loading, setLoading] = useState(true);
  // 当前操作中的用户 id，用于禁用对应行按钮，避免重复点击
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  // 权限弹窗：正在编辑权限的用户（null 时弹窗关闭）
  const [permUser, setPermUser] = useState<AdminUser | null>(null);
  const [permLoading, setPermLoading] = useState(false);
  // V4.12.0：高权限强制修改昵称弹窗（仅 super）
  const [renameUser, setRenameUser] = useState<AdminUser | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameLoading, setRenameLoading] = useState(false);

  // 关键词防抖 300ms：输入停止后才触发检索
  // V4.17.11 修复：搜索条件变化时同时回到第 1 页。
  // 原实现只更新 debouncedKeyword 而不重置 page —— 用户在第 3 页输入关键词时，
  // 会请求 page=3 的筛选结果；命中数不足 60 条时表格空白、却显示「共 N 条」，
  // 管理员误以为没有该用户。
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  // page 或防抖后的 keyword 变化时重新拉取用户列表
  useEffect(() => {
    fetchUsers();
  }, [page, debouncedKeyword]);

  // V4.17.15：请求序号守卫 —— 快速翻页/输入时，先发出的慢响应可能后到并覆盖新结果
  const fetchSeqRef = useRef(0);

  /** 按当前页码与关键字拉取用户列表 */
  const fetchUsers = async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    const result = await getUsers(page, pageSize, debouncedKeyword);
    if (seq !== fetchSeqRef.current) return; // 过期响应丢弃
    if (result.success && result.data) {
      setUsers(result.data);
      setTotal(result.pagination?.total || 0);
    }
    setLoading(false);
  };

  /**
   * 切换用户启用/禁用状态
   * 成功后本地翻转 is_active 字段，无需重新拉取列表。
   * @param id 用户 id
   * @param currentStatus 当前状态（1 启用 / 0 禁用）
   */
  const handleToggle = async (id: string, currentStatus: number) => {
    setActionLoading(id);
    const result = await toggleUser(id);
    if (result.success) {
      setUsers(users.map(u => u.id === id ? { ...u, is_active: currentStatus ? 0 : 1 } : u));
    }
    setActionLoading(null);
  };

  /**
   * 切换权限弹窗中某项权限（V4.1.0 扩展至七项）
   * 乐观更新本地状态，调用 API 仅传变更项，失败回滚。
   */
  const handlePermToggle = async (field: 'can_upload' | 'can_view' | 'can_download' | 'can_like' | 'can_comment' | 'can_forum_post' | 'can_ban_manage') => {
    if (!permUser) return;
    const currentValue = permUser[field] ?? 1;
    const newValue = currentValue ? 0 : 1;
    // 乐观更新
    setPermUser({ ...permUser, [field]: newValue });
    setPermLoading(true);
    const result = await verificationGuard('admin_user_admin', () => updateUserPermissions(permUser.id, { [field]: newValue }));
    if (result.success && result.data) {
      // 用服务端返回的快照同步列表与弹窗
      setUsers(users.map(u => u.id === permUser.id ? { ...u, ...result.data } : u));
      setPermUser({ ...permUser, ...result.data });
    } else {
      // 失败回滚
      setPermUser({ ...permUser, [field]: currentValue });
      alert(result.message || '权限更新失败');
    }
    setPermLoading(false);
  };

  /**
   * 高权限强制修改用户昵称（V4.12.0，PRD 4.4）
   * 不受用户年度 3 次限制；服务端记录 changed_by 与审计日志。
   */
  const handleForceRename = async () => {
    if (!renameUser || renameLoading) return;
    const next = renameValue.trim();
    if (next.length < 2 || next.length > 32) {
      alert('昵称长度须为 2-32 个字符');
      return;
    }
    setRenameLoading(true);
    const result = await verificationGuard('admin_user_admin', () => forceRenameUser(renameUser.id, next));
    if (result.success) {
      setRenameUser(null);
      await fetchUsers();
    } else {
      alert(result.message || '修改昵称失败');
    }
    setRenameLoading(false);
  };

  /**
   * 切换分页（带边界校验）
   * @param newPage 目标页码
   */
  const goToPage = (newPage: number) => {
    if (newPage >= 1 && newPage <= Math.ceil(total / pageSize)) {
      setPage(newPage);
    }
  };

  /**
   * 跳转用户封禁管理页（V4.1.0）：携带 userId 预选处罚目标
   * @param user 目标用户
   */
  const goToBans = (user: AdminUser) => {
    navigate(`/admin/bans?userId=${encodeURIComponent(user.id)}`);
  };

  /**
   * 渲染三态状态徽章
   * - banned_at 非空 → 已封禁（红色）
   * - is_active=0 且未封禁 → 禁用（橙色）
   * - 否则 → 正常（绿色）
   */
  const renderStatusBadge = (user: AdminUser) => {
    if (user.banned_at) {
      return <span className="px-2 py-1 rounded text-sm bg-red-100 text-red-700 font-medium">已封禁</span>;
    }
    if (!user.is_active) {
      return <span className="px-2 py-1 rounded text-sm bg-orange-50 text-orange-600">禁用</span>;
    }
    return <span className="px-2 py-1 rounded text-sm bg-green-50 text-green-600">正常</span>;
  };

  return (
    <div>
      {verificationModal}
      <div className="flex justify-between items-center mb-6">
        <h2 className="text-2xl font-bold text-gray-800">用户管理</h2>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            value={keyword}
            onChange={e => { setKeyword(e.target.value); setPage(1); }}
            placeholder="搜索用户名或邮箱..."
            className="pl-10 pr-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
          />
        </div>
      </div>

      {loading ? (
        <div className="text-gray-800 text-center py-10">加载中...</div>
      ) : (
        <>
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">用户</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">邮箱</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">状态</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">地区</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">注册时间</th>
                  <th className="text-left px-4 py-3 text-gray-600 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {users.map(user => {
                  const isBanned = !!user.banned_at;
                  return (
                    <tr key={user.id} className="border-t border-gray-200">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white text-sm">
                            <User className="w-4 h-4" />
                          </div>
                          <span className="text-gray-800">{user.username || user.email}</span>
                          <UserTitleBadge title={user.user_title} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-600">{user.email}</td>
                      <td className="px-4 py-3">
                        {renderStatusBadge(user)}
                        {/* V4.1.0：限时封禁解禁时间（L3 限时处罚） */}
                        {user.banned_until && (
                          <p className="text-xs text-gray-500 mt-1">解禁：{new Date(user.banned_until).toLocaleString('zh-CN')}</p>
                        )}
                      </td>
                      {/* V4.1.0：归属省份（登录采集，未采集显示占位符） */}
                      <td className="px-4 py-3 text-gray-600">
                        {user.region ? (
                          <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-gray-400" />{user.region}</span>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-600">{new Date(user.created_at).toLocaleString()}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          {/* 启用/禁用切换：被封禁时禁用此按钮（处罚解除后再启用/禁用） */}
                          <button
                            onClick={() => handleToggle(user.id, user.is_active)}
                            disabled={actionLoading === user.id || isBanned}
                            title={isBanned ? '封禁账号请到「用户封禁管理」解除' : (user.is_active ? '禁用' : '启用')}
                            className={`p-2 rounded-lg transition-colors ${
                              isBanned
                                ? 'text-gray-300 cursor-not-allowed'
                                : user.is_active
                                  ? 'text-green-600 hover:text-green-700 hover:bg-green-100 cursor-pointer'
                                  : 'text-red-600 hover:text-red-700 hover:bg-red-100 cursor-pointer'
                            }`}
                          >
                            {user.is_active ? <ToggleRight className="w-5 h-5" /> : <ToggleLeft className="w-5 h-5" />}
                          </button>
                          {/* V4.12.0：高权限强制修改昵称（仅 super） */}
                          {currentAdmin?.role === 'super' && (
                            <button
                              onClick={() => {
                                setRenameUser(user);
                                setRenameValue(user.username || '');
                              }}
                              title="强制修改昵称（不受年度 3 次限制）"
                              className="p-2 rounded-lg text-gray-600 hover:text-gray-800 hover:bg-gray-100 cursor-pointer transition-colors"
                            >
                              <PenLine className="w-5 h-5" />
                            </button>
                          )}
                          {/* 权限设置按钮 */}
                          <button
                            onClick={() => setPermUser(user)}
                            title="功能权限"
                            className="p-2 rounded-lg text-gray-600 hover:text-gray-800 hover:bg-gray-100 cursor-pointer transition-colors"
                          >
                            <Settings className="w-5 h-5" />
                          </button>
                          {/* V4.1.0：处罚职能收敛至封禁管理页（跳转预选） */}
                          <button
                            onClick={() => goToBans(user)}
                            title="前往用户封禁管理（三级处罚 / 撤销 / 历史）"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium transition-colors"
                          >
                            <Gavel className="w-3.5 h-3.5" />
                            处罚管理
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {users.length === 0 && (
              <div className="text-center py-10 text-gray-500">暂无用户</div>
            )}
          </div>

          <div className="flex items-center justify-between mt-6">
            <p className="text-gray-500">共 {total} 条记录</p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => goToPage(page - 1)}
                disabled={page === 1}
                className="p-2 bg-gray-100 hover:bg-gray-200 disabled:bg-gray-200 disabled:text-gray-400 text-gray-800 rounded-lg transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="text-gray-600 px-2">{page} / {Math.ceil(total / pageSize)}</span>
              <button
                onClick={() => goToPage(page + 1)}
                disabled={page >= Math.ceil(total / pageSize)}
                className="p-2 bg-gray-100 hover:bg-gray-200 disabled:bg-gray-200 disabled:text-gray-400 text-gray-800 rounded-lg transition-colors"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* 权限设置弹窗 */}
      {permUser && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => !permLoading && setPermUser(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-semibold text-gray-800">功能权限</h3>
              <button
                onClick={() => !permLoading && setPermUser(null)}
                disabled={permLoading}
                className="text-gray-400 hover:text-gray-600 cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-4">
              <p className="text-sm text-gray-600 mb-4">
                用户：<span className="font-medium text-gray-800">{permUser.username || permUser.email}</span>
                <UserTitleBadge title={permUser.user_title} />
              </p>
              <div className="space-y-3">
                {PERMISSION_FIELDS.map(({ key, label, desc }) => {
                  const value = permUser[key] ?? 1;
                  const allowed = !!value;
                  return (
                    <div key={key} className="flex items-start justify-between p-3 rounded-lg bg-gray-50">
                      <div className="flex-1 mr-3">
                        <p className="text-sm font-medium text-gray-800">{label}</p>
                        <p className="text-xs text-gray-500 mt-0.5">{desc}</p>
                      </div>
                      <button
                        onClick={() => handlePermToggle(key)}
                        disabled={permLoading}
                        className={`flex-shrink-0 relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                          allowed ? 'bg-green-500' : 'bg-gray-300'
                        }`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${allowed ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-gray-400 mt-4">所有权限变更均记录审计日志，含操作人与变更内容。</p>
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => setPermUser(null)}
                disabled={permLoading}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg cursor-pointer transition-colors disabled:opacity-50"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}
      {/* V4.12.0：强制修改昵称弹窗（仅 super） */}
      {renameUser && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => !renameLoading && setRenameUser(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-semibold text-gray-800">强制修改昵称</h3>
              <button
                onClick={() => !renameLoading && setRenameUser(null)}
                disabled={renameLoading}
                className="text-gray-400 hover:text-gray-600 cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-4">
              <p className="text-sm text-gray-600 mb-3">
                用户：<span className="font-medium text-gray-800">{renameUser.username || renameUser.email}</span>
              </p>
              <label className="block text-xs text-gray-500 mb-1">新昵称（2-32 个字符）</label>
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                disabled={renameLoading}
                maxLength={32}
                className="w-full px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-400 mt-3">高权限修改不受用户年度 3 次限制，操作将记录审计日志。</p>
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2">
              <button
                onClick={() => setRenameUser(null)}
                disabled={renameLoading}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg cursor-pointer transition-colors disabled:opacity-50"
              >
                取消
              </button>
              <button
                onClick={() => void handleForceRename()}
                disabled={renameLoading}
                className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-lg cursor-pointer transition-colors disabled:opacity-50"
              >
                {renameLoading ? '保存中...' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
