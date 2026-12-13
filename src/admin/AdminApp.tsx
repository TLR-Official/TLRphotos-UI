/**
 * 管理后台入口
 * 负责管理员鉴权与页面路由：根据本地 token 校验登录状态，
 * 未登录显示 LoginPage，已登录则按 URL 路径切换页面。
 * 支持 /admin/photos/:id 路由进入照片审核详情页。
 * V4.0.0：新增 /admin/appeals（申诉裁决）、/admin/my-audits（我的已处理）、
 * /admin/forum（论坛治理占位页）与 /admin/news（新闻管理：列表 / 新建 / 编辑）。
 * V4.1.0：新增 /admin/bans（用户封禁管理）与 /admin/announcements（公告管理）。
 * V4.3.0：/admin/forum 落地为论坛治理页（板块管理 + 帖子管理），占位页移除。
 */
import { lazy, Suspense, useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LoginPage } from './LoginPage';
import { ForceChangePassword } from './ForceChangePassword';
import { Layout } from './Layout';
import { DashboardPage } from './DashboardPage';
import { PhotosPage } from './PhotosPage';
import { AdminsPage } from './AdminsPage';
import { UsersPage } from './UsersPage';
import { LogsPage } from './LogsPage';
import { MyAuditsPage } from './MyAuditsPage';
import { AppealsPage } from './AppealsPage';
import { NewsPage } from './NewsPage';
import { AnnouncementsPage } from './AnnouncementsPage';
import { SiteContentPage } from './SiteContentPage';
import { ForumPage } from './ForumPage';
import { InvitesPage } from './InvitesPage';
import { getCurrentAdmin, getAdminToken, setAdminToken } from './api';
import type { AdminUser } from './types';
import { canAccessPage } from './permissions';

/**
 * V4.10.0：三个体积最大的页面改为按需加载
 * - PhotoDetailPage 会带入整个 audit-tools（9 个工具 + 像素分析算法）
 * - NewsEditorPage 带入 Markdown/KaTeX 渲染链
 * - BansPage 带入处罚表单与历史列表
 */
const PhotoDetailPage = lazy(() =>
  import('./PhotoDetailPage').then((m) => ({ default: m.PhotoDetailPage })),
);
const NewsEditorPage = lazy(() =>
  import('./NewsEditorPage').then((m) => ({ default: m.NewsEditorPage })),
);
const BansPage = lazy(() =>
  import('./BansPage').then((m) => ({ default: m.BansPage })),
);

/**
 * 从 URL 路径解析照片 ID
 * @param pathname 当前 URL 路径
 * @returns 照片 ID 或 undefined
 */
function parsePhotoIdFromPath(pathname: string): string | undefined {
  const match = pathname.match(/^\/admin\/photos\/(.+)$/);
  return match ? match[1] : undefined;
}

/**
 * 从 URL 路径解析新闻编辑器模式：
 * /admin/news/new → 新建（返回 'new'）；/admin/news/:id/edit → 编辑（返回新闻 id）；其余返回 undefined
 * @param pathname 当前 URL 路径
 * @returns 'new' | 新闻 id | undefined
 */
function parseNewsEditorFromPath(pathname: string): string | undefined {
  if (pathname.startsWith('/admin/news/new')) return 'new';
  const match = pathname.match(/^\/admin\/news\/([^/]+)\/edit$/);
  return match ? match[1] : undefined;
}

/**
 * 从 URL 路径获取当前页面标识（用于侧边栏高亮）
 * @param pathname 当前 URL 路径
 * @returns 页面标识
 */
function getPageIdFromPath(pathname: string): string {
  if (pathname.startsWith('/admin/photos')) return 'photos';
  if (pathname.startsWith('/admin/admins')) return 'admins';
  if (pathname.startsWith('/admin/users')) return 'users';
  if (pathname.startsWith('/admin/logs')) return 'logs';
  if (pathname.startsWith('/admin/appeals')) return 'appeals';
  if (pathname.startsWith('/admin/my-audits')) return 'my-audits';
  if (pathname.startsWith('/admin/forum')) return 'forum';
  if (pathname.startsWith('/admin/news')) return 'news';
  if (pathname.startsWith('/admin/bans')) return 'bans';
  if (pathname.startsWith('/admin/announcements')) return 'announcements';
  if (pathname.startsWith('/admin/site-content')) return 'site-content';
  if (pathname.startsWith('/admin/invites')) return 'invites';
  if (pathname.startsWith('/admin/dashboard')) return 'dashboard';
  return 'dashboard';
}

/**
 * 管理后台入口组件
 * @returns 登录页 / 加载态 / 后台主框架 JSX
 */
export function AdminApp() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();
  const navigate = useNavigate();

  // 首次挂载：存在 token 则校验有效性，否则直接结束 loading
  useEffect(() => {
    const token = getAdminToken();
    if (token) {
      checkAuth();
    } else {
      setLoading(false);
    }
  }, []);

  /** 校验当前 token 并拉取管理员信息，更新登录状态 */
  const checkAuth = async () => {
    const result = await getCurrentAdmin();
    if (result.success && result.admin) {
      setAdmin(result.admin);
      setIsLoggedIn(true);
    } else {
      setIsLoggedIn(false);
    }
    setLoading(false);
  };

  /** 登录成功回调：重新校验并拉取管理员信息 */
  const handleLogin = () => {
    checkAuth();
  };

  /**
   * 退出登录：清除本地凭据、重置登录态与管理员信息。
   * 供 Layout 退出按钮与强制改密页「放弃登录」复用。
   */
  const handleLogout = () => {
    setAdminToken(null);
    setIsLoggedIn(false);
    setAdmin(null);
  };

  if (loading) {
    return <div className="min-h-screen bg-white flex items-center justify-center text-gray-800">加载中...</div>;
  }

  if (!isLoggedIn) {
    return <LoginPage onLogin={handleLogin} />;
  }

  if (!admin) {
    return <div className="min-h-screen bg-white flex items-center justify-center text-gray-800">未获取到管理员信息</div>;
  }

  // 强制改密门：未完成改密不渲染任何后台业务页面
  if (admin.must_change_password === 1) {
    return <ForceChangePassword onDone={handleLogin} onLogout={handleLogout} />;
  }

  // 基于 URL 路径计算当前页面标识和照片 ID
  const pageId = getPageIdFromPath(location.pathname);
  const photoId = parsePhotoIdFromPath(location.pathname);
  // 新闻编辑器路由参数：'new'（新建）或新闻 id（编辑），非编辑器路径为 undefined
  const newsEditorId = parseNewsEditorFromPath(location.pathname);

  /**
   * 处理侧边栏导航：基于 URL 跳转
   * @param pageId 目标页面标识
   */
  const handleNavigate = (targetPageId: string) => {
    switch (targetPageId) {
      case 'dashboard':
        navigate('/admin/dashboard');
        break;
      case 'photos':
        navigate('/admin/photos');
        break;
      case 'appeals':
        navigate('/admin/appeals');
        break;
      case 'my-audits':
        navigate('/admin/my-audits');
        break;
      case 'admins':
        navigate('/admin/admins');
        break;
      case 'users':
        navigate('/admin/users');
        break;
      case 'logs':
        navigate('/admin/logs');
        break;
      case 'forum':
        navigate('/admin/forum');
        break;
      case 'news':
        navigate('/admin/news');
        break;
      case 'bans':
        navigate('/admin/bans');
        break;
      case 'announcements':
        navigate('/admin/announcements');
        break;
      case 'site-content':
        navigate('/admin/site-content');
        break;
      case 'invites':
        navigate('/admin/invites');
        break;
      default:
        navigate('/admin/dashboard');
    }
  };

  /** 根据路径渲染对应页面 */
  const renderPage = () => {
    // V4.17.6：页面级角色门。
    // 此前该判定只用于隐藏侧边栏菜单；低权限角色手动输入 URL 时页面照常渲染，
    // 随后接口 403，表现为表格空白或永久「加载中」，用户不知道是没有权限。
    // 后端始终是最终防线，这里只负责给出明确提示。
    if (admin && !canAccessPage(admin.role, pageId)) {
      return (
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center">
          <p className="text-base font-medium text-gray-800 mb-2">无访问权限</p>
          <p className="text-sm text-gray-500">
            当前账号角色（{admin.role}）无权访问该页面，请联系超级管理员。
          </p>
        </div>
      );
    }

    // 照片详情页（有 photoId 时）：传入 currentAdmin 供分配下拉做角色判断
    if (pageId === 'photos' && photoId) {
      return <PhotoDetailPage id={photoId} currentAdmin={admin} />;
    }

    // 新闻编辑器（新建 /admin/news/new 或编辑 /admin/news/:id/edit）
    if (pageId === 'news' && newsEditorId !== undefined) {
      return <NewsEditorPage newsId={newsEditorId === 'new' ? undefined : newsEditorId} />;
    }

    switch (pageId) {
      case 'dashboard':
        return <DashboardPage />;
      case 'photos':
        return <PhotosPage />;
      case 'appeals':
        return <AppealsPage />;
      case 'my-audits':
        return <MyAuditsPage />;
      case 'admins':
        return <AdminsPage currentAdmin={admin} />;
      case 'users':
        return <UsersPage currentAdmin={admin} />;
      case 'logs':
        return <LogsPage />;
      case 'forum':
        return <ForumPage currentAdmin={admin} />;
      case 'news':
        return <NewsPage />;
      case 'bans':
        return <BansPage currentAdmin={admin} />;
      case 'announcements':
        return <AnnouncementsPage currentAdmin={admin} />;
      case 'site-content':
        return <SiteContentPage currentAdmin={admin} />;
      case 'invites':
        return <InvitesPage currentAdmin={admin} />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <Layout
      admin={admin}
      currentPage={pageId}
      onNavigate={handleNavigate}
      onLogout={handleLogout}
    >
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20 text-sm text-gray-500">
            页面加载中…
          </div>
        }
      >
        {renderPage()}
      </Suspense>
    </Layout>
  );
}
