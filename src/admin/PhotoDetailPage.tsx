/**
 * 照片审核详情页
 * 展示大图预览、完整元数据（EXIF + 用户填写）、上传者信息，
 * 并在底部提供通过/拒绝审核的操作按钮。
 * V4.0.0：approved 状态增加「召回」（窗口内静默 / 超窗需原因）、「确认热门」与「分配/转移」操作。
 */
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  X,
  MapPin,
  Camera,
  Aperture,
  Gauge,
  Maximize2,
  Tag,
  User,
  Image as ImageIcon,
  Hash,
  Eye,
  ThumbsUp,
  ShieldAlert,
  Gavel,
  Trash2,
  Star,
} from 'lucide-react';
import {
  getPhotoDetail,
  approvePhoto,
  rejectPhoto,
  getAdminToken,
  getAdminUsers,
  recallPhoto,
  confirmPhotoHot,
  assignPhoto,
  updatePhotoMeta,
  deleteAdminPhoto,
  setPhotoFeatured,
} from './api';
import type { AdminPhotoDetail, AdminUser } from './types';
import { CachedImage } from '../components/CachedImage';
import { AuditToolkit } from './audit-tools';
import { MobileReadOnlyNotice } from './MobileReadOnlyNotice';
import { UserTitleBadge } from '../shared/UserTitleBadge';
import { resolveAvatarUrl } from '../shared/avatarUrl';
import { RegistrationField } from './audit-form/RegistrationField';
import { isRegistrationDraftValid } from '../shared/registration';
import { LocationField, type LocationDraft } from './audit-form/LocationField';

/**
 * 照片审核详情页组件
 * @param id 照片 ID
 * @param currentAdmin 当前登录管理员（用于判断是否展示分配下拉：分配对象列表接口仅 super/zone_master 可访问）
 * @returns 加载态 / 详情页 JSX
 */
export function PhotoDetailPage({ id, currentAdmin }: { id: string; currentAdmin?: AdminUser | null }) {
  const navigate = useNavigate();
  const [photo, setPhoto] = useState<AdminPhotoDetail | null>(null);
  const [loading, setLoading] = useState(true);
  // V4.17.0：审核详情页的主图切换。
  // 历史实现让三个「水印图 / 预览图 / 原图」按钮把同一个值写回 photo 对象，
  // 主图始终按固定优先级（水印图 > 预览图 > 原图）选取，点击完全无效果 ——
  // 审核员无法查看原图细节（脏污/锐度判断的关键入口），等于该功能不存在。
  const [imageVariant, setImageVariant] = useState<'watermarked' | 'preview' | 'original'>('watermarked');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');
  // V4.17.0：拆分为「加载失败」与「操作失败」两种状态。
  // 历史实现把「保存信息 / 通过 / 拒绝」的业务失败也写进 error，而渲染分支
  // `if (error || !photo)` 会整页替换为错误页 —— 审核员因注册号格式不合法点保存，
  // 就被踢出详情页，已填写的草稿与驳回理由全部丢失。操作失败应走行内提示。
  const [loadError, setLoadError] = useState('');
  // 管理员 Token：用于加载需要鉴权的未审核照片图片
  const adminToken = getAdminToken();

  // V4.0.0 操作状态
  // notice：底部操作栏上方的操作结果提示
  const [notice, setNotice] = useState('');
  // recallLoading：召回请求进行中；showRecallModal：超窗原因对话框
  const [recallLoading, setRecallLoading] = useState(false);
  const [showRecallModal, setShowRecallModal] = useState(false);
  const [recallReason, setRecallReason] = useState('');
  // hotLoading：确认热门请求进行中
  const [hotLoading, setHotLoading] = useState(false);
  // V4.12.0：热门时长（天，PRD 4.2 白名单）与审核端删除状态
  const [hotDays, setHotDays] = useState(30);
  const [deleteLoading, setDeleteLoading] = useState(false);
  // V4.16.0：精品图——审核通过时同步设置（仅上传者勾选意愿时可选）、已过审作品的精品图切换
  const [featuredOnApprove, setFeaturedOnApprove] = useState(false);
  const [featuredLoading, setFeaturedLoading] = useState(false);
  // 分配：候选审核员列表与选中项（仅 super/zone_master 加载）
  const [assignees, setAssignees] = useState<AdminUser[]>([]);
  const [assigneeId, setAssigneeId] = useState('');
  const [assignLoading, setAssignLoading] = useState(false);

  // V4.10.0：审核信息草稿（注册号 / 拍摄地点 / 经纬度）
  const [metaDraft, setMetaDraft] = useState({
    registration_number: '',
    location: '',
    latitude: null as number | null,
    longitude: null as number | null,
  });
  const [metaDirty, setMetaDirty] = useState(false);
  const [metaSaving, setMetaSaving] = useState(false);
  // 详情请求序号：快速切换照片时丢弃过期响应
  const detailRequestId = useRef(0);

  // 是否可展示分配下拉：分配对象列表接口（GET /admin/users）仅 super/zone_master 可访问
  const canAssign = !currentAdmin || currentAdmin.role === 'super' || currentAdmin.role === 'zone_master';

  // 加载照片详情
  useEffect(() => {
    if (!id) return;
    fetchDetail();
  }, [id]);

  // 分配候选：照片进入 approved 状态时拉取管理员列表并过滤启用状态的 zone_auditor / zone_master
  const photoStatus = photo?.status;
  useEffect(() => {
    if (photoStatus === 'approved' && canAssign) {
      getAdminUsers().then((res) => {
        if (res.success && res.data) {
          setAssignees(res.data.filter((a) => a.is_active && (a.role === 'zone_auditor' || a.role === 'zone_master')));
        }
      }).catch(() => {});
    }
  }, [photoStatus, canAssign]);

  /** 拉取照片详情 */
  const fetchDetail = async () => {
    setLoading(true);
    setLoadError('');
    setNotice('');
    if (!id) return;

    // V4.10.0：请求序号守卫，快速切换照片时只接受最新一次响应
    const requestId = ++detailRequestId.current;
    const result = await getPhotoDetail(id);
    if (requestId !== detailRequestId.current) return;

    if (result.success && result.data) {
      setPhoto(result.data);
      // 详情加载完成埋点（供性能浮层读取）
      try {
        performance.mark('photo-detail:detail-loaded');
      } catch {
        // 部分浏览器不支持 performance.mark，忽略
      }
      // 同步审核信息草稿（保存/召回后刷新也走这里）
      setMetaDraft({
        registration_number: result.data.registration_number || '',
        location: result.data.location || '',
        latitude: result.data.latitude ?? null,
        longitude: result.data.longitude ?? null,
      });
      setMetaDirty(false);
    } else if (!result.success && result.message && result.message.includes('分区')) {
      // 后端返回 403：当前管理员无权访问该照片所属分区
      setLoadError('forbidden_zone');
    } else {
      setLoadError(result.message || '加载失败');
    }
    setLoading(false);
  };

  /**
   * 展示操作结果提示（3 秒自动清空）
   * @param text 提示文本
   */
  const showNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 3000);
  };

  /** V4.10.0：注册号草稿是否可提交（空、N/A 或合法格式） */
  const metaValid = isRegistrationDraftValid(metaDraft.registration_number);

  /**
   * 保存审核信息草稿（无改动时直接放行）。
   * 通过/拒绝前会先调用，避免「改了没保存就被审核」。
   * @returns 是否可继续执行审核动作
   */
  const saveMeta = async (): Promise<boolean> => {
    if (!id || !metaDirty) return true;
    if (!metaValid) {
      setError('注册号格式不合法，请修正后再保存');
      return false;
    }

    setMetaSaving(true);
    const registration = metaDraft.registration_number.trim();
    const location = metaDraft.location.trim();
    const registrationValue = registration === '' ? null : registration;
    const locationValue = location === '' ? null : location;

    const result = await updatePhotoMeta(id, {
      registration_number: registrationValue,
      location: locationValue,
      latitude: metaDraft.latitude,
      longitude: metaDraft.longitude,
    });
    setMetaSaving(false);

    if (!result.success) {
      setError(result.message || '信息保存失败');
      return false;
    }

    // 本地同步后端归一结果（N/A 时后端会清空自动识别的机型/航司）
    setPhoto((prev) =>
      prev
        ? {
            ...prev,
            registration_number: registrationValue,
            location: locationValue,
            latitude: metaDraft.latitude,
            longitude: metaDraft.longitude,
            ...(registrationValue === null || registrationValue === 'N/A'
              ? { aircraft_type: null, airline: null }
              : {}),
          }
        : prev
    );
    setMetaDirty(false);
    showNotice('信息已保存');
    return true;
  };

  /** 通过审核 */
  const handleApprove = async () => {
    if (!id) return;
    setActionLoading(true);
    // 先落盘审核信息，失败则中止审核
    if (!(await saveMeta())) {
      setActionLoading(false);
      return;
    }
    const result = await approvePhoto(id, featuredOnApprove);
    if (result.success) {
      navigate('/admin/photos');
    } else {
      setError(result.message || '操作失败');
    }
    setActionLoading(false);
  };

  /** 拒绝审核 */
  const handleReject = async () => {
    if (!id || !rejectReason.trim()) return;
    setActionLoading(true);
    // 先落盘审核信息，失败则中止审核
    if (!(await saveMeta())) {
      setActionLoading(false);
      return;
    }
    const result = await rejectPhoto(id, rejectReason.trim());
    if (result.success) {
      navigate('/admin/photos');
    } else {
      setError(result.message || '操作失败');
    }
    setActionLoading(false);
  };

  /**
   * 召回已通过照片（V4.0.0）
   * 流程：先无 reason 调用 → 窗口内静默召回成功直接刷新；
   * 400 REASON_REQUIRED 弹出原因对话框由用户重发；400 HOT_NOT_RECALLABLE 提示热门不可召回。
   */
  const handleRecall = async (reason?: string) => {
    if (!id || recallLoading) return;
    setRecallLoading(true);
    const result = await recallPhoto(id, reason?.trim() || undefined);
    if (result.success) {
      setShowRecallModal(false);
      setRecallReason('');
      // 按后端响应区分：窗口内静默（不通知所有者）/ 超窗召回（已推送召回通知）
      showNotice(result.data?.silent ? '已召回至待审核（窗口内静默，未通知所有者）' : '已召回至待审核，已通知作品所有者');
      await fetchDetail();
    } else if (result.code === 'REASON_REQUIRED') {
      // 超窗召回：必须填写原因，弹出原因对话框等待用户重发
      setShowRecallModal(true);
      showNotice('已超出召回时限，请填写召回原因');
    } else {
      // 含 HOT_NOT_RECALLABLE（热门作品禁止召回）与无权限等场景
      setShowRecallModal(false);
      showNotice(result.message || '召回失败');
    }
    setRecallLoading(false);
  };

  /** 确认热门（V4.0.0，V4.12.0 支持时长）：二次确认后调用，成功后刷新详情展示已确认状态 */
  const handleConfirmHot = async () => {
    if (!id || hotLoading) return;
    if (!confirm(`确认将该作品评为热门 ${hotDays} 天？到期后将自动取消热门标识，且确认后不可再被召回。`)) return;
    setHotLoading(true);
    const result = await confirmPhotoHot(id, hotDays);
    if (result.success) {
      showNotice(result.message || '已确认为热门作品');
      await fetchDetail();
    } else {
      showNotice(result.message || '操作失败');
    }
    setHotLoading(false);
  };

  /** 设置 / 取消精品图（V4.16.0）：仅已过审且上传者勾选推荐意愿的作品可设为精品图 */
  const handleToggleFeatured = async () => {
    if (!id || !photo || featuredLoading) return;
    const next = photo.is_featured !== 1;
    if (next) {
      if (photo.is_hot !== 1) {
        showNotice('上传者未勾选精品图推荐意愿，不能设为精品图');
        return;
      }
      if (!confirm('确认将该作品设为首页精品图？首页轮播将优先展示精品图。')) return;
    } else if (!confirm('确认取消该作品的精品图标记？')) {
      return;
    }
    setFeaturedLoading(true);
    const result = await setPhotoFeatured(id, next);
    if (result.success) {
      showNotice(result.message || (next ? '已设为精品图' : '已取消精品图'));
      await fetchDetail();
    } else {
      showNotice(result.message || '操作失败');
    }
    setFeaturedLoading(false);
  };

  /** 审核端删除已过审作品（V4.12.0，PRD 7.2）：两级确认后永久删除照片与 OSS 对象 */
  const handleDeletePhoto = async () => {
    if (!id || deleteLoading) return;
    if (!confirm('删除后不可恢复，将同时清除原图、缩略图、预览图与评论。确定删除该作品？')) return;
    if (!confirm('再次确认：该作品已通过审核，删除将从作品集与热门位移除。仍要删除？')) return;
    setDeleteLoading(true);
    const result = await deleteAdminPhoto(id);
    if (result.success) {
      navigate('/admin/photos');
      return;
    }
    showNotice(result.message || '删除失败');
    setDeleteLoading(false);
  };

  /** 分配/转移审核任务（V4.0.0）：将照片指派给下拉选中的审核员 */
  const handleAssign = async () => {
    if (!id || !assigneeId || assignLoading) return;
    setAssignLoading(true);
    const result = await assignPhoto(id, assigneeId);
    if (result.success) {
      showNotice(result.message || '照片已分配');
    } else {
      showNotice(result.message || '分配失败');
    }
    setAssignLoading(false);
  };

  // 加载态
  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-gray-500">加载中...</div>
      </div>
    );
  }

  // 分区权限被拒：展示专门的占位提示，不显示任何照片内容
  if (error === 'forbidden_zone') {
    return (
      <div className="bg-white rounded-lg border border-gray-200 py-20 flex flex-col items-center justify-center text-center">
        <ShieldAlert className="w-20 h-20 text-gray-800 mb-6" />
        <p className="text-2xl font-bold text-black mb-8">该图片不是你所负责的分区</p>
        <button
          onClick={() => navigate('/admin/photos')}
          className="px-6 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg font-medium transition-colors"
        >
          返回列表
        </button>
      </div>
    );
  }

  // 错误态
  // 仅「加载失败」才整页替换；业务操作失败走行内提示，不踢出详情页
  if (loadError || !photo) {
    return (
      <div className="text-center py-20">
        <p className="text-red-500 mb-4">{loadError || '照片不存在'}</p>
        <button
          onClick={() => navigate('/admin/photos')}
          className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
        >
          返回列表
        </button>
      </div>
    );
  }

  // 确定要展示的主图：按用户选择的 variant 取，缺失时逐级回退
  // （水印图 → 预览图 → 原图），保证任何数据形态下都有图可看。
  const mainImage =
    (imageVariant === 'original'
      ? photo.original_url
      : imageVariant === 'preview'
        ? photo.preview_url || photo.original_url
        : photo.watermarked_url || photo.preview_url || photo.original_url) || photo.original_url;

  return (
    <div className="max-w-6xl mx-auto">
      <MobileReadOnlyNotice />
      {/* 操作失败行内提示：保存/通过/拒绝等业务失败不再整页替换，保留表单与草稿 */}
      {error && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
          <p className="text-sm text-red-700">{error}</p>
          <button
            onClick={() => setError('')}
            className="text-sm text-red-600 hover:text-red-800 shrink-0"
            aria-label="关闭提示"
          >
            关闭
          </button>
        </div>
      )}
      {/* 顶部：返回按钮 + 标题 + 状态徽章 */}
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => navigate('/admin/photos')}
          className="flex items-center gap-2 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
          返回列表
        </button>
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold text-gray-800">{photo.title}</h1>
          {photo.is_featured === 1 && (
            <span className="px-2.5 py-1 rounded-full text-xs font-medium border bg-amber-50 text-amber-700 border-amber-200">
              精品图
            </span>
          )}
          {photo.is_hot_confirmed === 1 && (
            <span className="px-2.5 py-1 rounded-full text-xs font-medium border bg-blue-50 text-blue-700 border-blue-200">
              已确认热门
            </span>
          )}
          <StatusBadge status={photo.status} />
        </div>
      </div>

      {/* 主体：左侧图片 + 右侧信息 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 左侧：大图预览 + 审核工具集 */}
        <div className="lg:col-span-2">
          <AuditToolkit
            src={mainImage}
            alt={photo.title}
            authToken={adminToken || undefined}
            imageClassName="w-full max-h-[600px] object-contain bg-gray-50"
            onImageLoad={() => {
              // 开图完成埋点（供性能浮层读取）
              try {
                performance.mark('photo-detail:image-loaded');
              } catch {
                // 忽略不支持 performance.mark 的环境
              }
            }}
            footer={
              <>
                <div className="flex items-center gap-4">
                  {photo.width > 0 && photo.height > 0 && (
                    <span className="flex items-center gap-1">
                      <Maximize2 className="w-4 h-4" />
                      {photo.width} × {photo.height}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Eye className="w-4 h-4" />
                    {photo.views}
                  </span>
                  <span className="flex items-center gap-1">
                    <ThumbsUp className="w-4 h-4" />
                    {photo.likes}
                  </span>
                </div>
                {photo.watermark_config && (
                  <span className="flex items-center gap-1 text-blue-800">
                    <ImageIcon className="w-4 h-4" />
                    已添加水印
                  </span>
                )}
              </>
            }
          />

          {/* 缩略图选择 */}
          <div className="flex gap-3 mt-4">
            {photo.watermarked_url && (
              <ThumbButton
                src={photo.watermarked_url}
                active={imageVariant === 'watermarked'}
                onClick={() => setImageVariant('watermarked')}
                label="水印图"
                authToken={adminToken || undefined}
              />
            )}
            {photo.preview_url && (
              <ThumbButton
                src={photo.preview_url}
                active={imageVariant === 'preview'}
                onClick={() => setImageVariant('preview')}
                label="预览图"
                authToken={adminToken || undefined}
              />
            )}
            <ThumbButton
              src={photo.original_url}
              active={imageVariant === 'original'}
              onClick={() => setImageVariant('original')}
              label="原图"
              authToken={adminToken || undefined}
            />
          </div>
        </div>

        {/* 右侧：详细信息 */}
        <div className="space-y-4">
          {/* 上传者信息 */}
          <InfoCard title="上传者信息" icon={<User className="w-5 h-5" />}>
            <div className="flex items-center gap-3">
              {photo.uploader_avatar ? (
                <img
                  src={resolveAvatarUrl(photo.uploader_avatar) ?? undefined}
                  alt={photo.uploader_name}
                  className="w-10 h-10 rounded-full object-cover"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center text-gray-500">
                  <User className="w-5 h-5" />
                </div>
              )}
              <div>
                <p className="font-medium text-gray-800">
                  {photo.uploader_name || '匿名用户'}
                  <UserTitleBadge title={photo.uploader_title} />
                </p>
                <p className="text-xs text-gray-500">
                  {new Date(photo.created_at).toLocaleString('zh-CN')}
                </p>
              </div>
            </div>
            {/* V4.1.0：跳转用户封禁管理页预选该上传者 */}
            {photo.user_id && (
              <button
                onClick={() => navigate(`/admin/bans?userId=${encodeURIComponent(photo.user_id!)}`)}
                className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-sm font-medium transition-colors"
              >
                <Gavel className="w-4 h-4" />
                处罚该用户
              </button>
            )}
          </InfoCard>

          {/* 用户填写信息（V4.10.0：注册号与拍摄地点可编辑，审核前自动保存） */}
          <InfoCard title="用户填写信息" icon={<Hash className="w-5 h-5" />}>
            <div className="space-y-3 text-sm">
              <InfoRow label="标题" value={photo.title} />
              {photo.category === 'aviation' ? (
                <RegistrationField
                  value={metaDraft.registration_number}
                  disabled={actionLoading || metaSaving}
                  onChange={(value) => {
                    setMetaDraft((prev) => ({ ...prev, registration_number: value }));
                    setMetaDirty(true);
                  }}
                />
              ) : (
                <InfoRow
                  label={photo.category === 'railway' ? '机车信息' : '车辆信息'}
                  value={
                    String(
                      photo.structured_tags?.[photo.category === 'railway' ? '车号' : '车辆编号'] ?? '',
                    ) || '（未填写）'
                  }
                />
              )}
              {photo.is_hot === 1 && (
                <p className="text-sm text-gray-600">用户推荐意愿: 是（可作为精品图候选）</p>
              )}
              <LocationField
                value={metaDraft as LocationDraft}
                onChange={(next) => {
                  // 仅更新地点三项，保留注册号草稿
                  setMetaDraft((prev) => ({ ...prev, ...next }));
                  setMetaDirty(true);
                }}
                originalUrl={photo.original_url}
                authToken={adminToken || undefined}
                disabled={actionLoading || metaSaving}
              />
              <InfoRow
                label="描述"
                value={photo.description || '（未填写）'}
                multiline
              />
              {photo.tags && photo.tags.length > 0 && (
                <div>
                  <span className="text-gray-500 text-xs block mb-1">标签</span>
                  <div className="flex flex-wrap gap-1">
                    {photo.tags.map((tag, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 text-xs"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {photo.category && (
                <InfoRow label="分类" value={photo.category} />
              )}

              {/* 保存行：仅在有未保存修改时可点击；通过/拒绝会先自动保存 */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-gray-100">
                <span className="text-xs text-gray-400">
                  {metaDirty ? '有未保存的修改' : '通过/拒绝时会自动保存此处修改'}
                </span>
                <button
                  type="button"
                  onClick={() => void saveMeta()}
                  disabled={!metaDirty || metaSaving || actionLoading || !metaValid}
                  className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:bg-gray-300 text-white text-xs font-medium transition-colors"
                >
                  {metaSaving ? '保存中…' : '保存信息'}
                </button>
              </div>
            </div>
          </InfoCard>

          {/* EXIF 元数据 */}
          <InfoCard title="EXIF 元数据" icon={<Camera className="w-5 h-5" />}>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <InfoRow
                label="相机"
                value={photo.camera_model || '-'}
                icon={<Camera className="w-3 h-3" />}
              />
              <InfoRow
                label="设备"
                value={photo.vehicle || '-'}
                icon={<ImageIcon className="w-3 h-3" />}
              />
              <InfoRow
                label="焦距"
                value={photo.focal_length || '-'}
                icon={<Aperture className="w-3 h-3" />}
              />
              <InfoRow
                label="光圈"
                value={photo.aperture || '-'}
                icon={<Aperture className="w-3 h-3" />}
              />
              <InfoRow
                label="ISO"
                value={photo.iso ? String(photo.iso) : '-'}
                icon={<Gauge className="w-3 h-3" />}
              />
              <InfoRow
                label="快门"
                value={photo.shutter_speed || '-'}
                icon={<Gauge className="w-3 h-3" />}
              />
              <InfoRow
                label="位置"
                value={metaDraft.location || '-'}
                icon={<MapPin className="w-3 h-3" />}
              />
            </div>
          </InfoCard>

          {/* 水印配置 */}
          {photo.watermark_config && (
            <InfoCard title="水印配置" icon={<ImageIcon className="w-5 h-5" />}>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <InfoRow
                  label="水印文字"
                  value={photo.watermark_config.text}
                />
                <InfoRow
                  label="位置"
                  value={`(${photo.watermark_config.x}, ${photo.watermark_config.y})`}
                />
                <InfoRow
                  label="大小"
                  value={String(photo.watermark_config.size)}
                />
                <InfoRow
                  label="透明度"
                  value={`${Math.round(photo.watermark_config.opacity * 100)}%`}
                />
              </div>
            </InfoCard>
          )}

          {/* 结构化标签 */}
          {photo.structured_tags && Object.keys(photo.structured_tags).length > 0 && (
            <InfoCard title="结构化标签" icon={<Tag className="w-5 h-5" />}>
              <div className="space-y-2 text-sm">
                {Object.entries(photo.structured_tags).map(([key, value]) => (
                  <InfoRow key={key} label={key} value={String(value)} />
                ))}
              </div>
            </InfoCard>
          )}

          {/* 驳回理由（仅 rejected 状态显示） */}
          {photo.status === 'rejected' && photo.rejection_reason && (
            <div className="rounded-xl p-4 bg-red-50 border border-red-200">
              <p className="text-sm font-medium text-red-800 mb-1">驳回理由</p>
              <p className="text-sm text-red-600">{photo.rejection_reason}</p>
            </div>
          )}
        </div>
      </div>

      {/* 底部操作栏：approved 状态的召回 / 确认热门 / 分配（V4.0.0） */}
      {photo.status === 'approved' && (
        <div className="mt-8 rounded-xl border border-gray-200 bg-white p-4">
          {notice && (
            <p className="mb-3 text-sm text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-4 py-2">
              {notice}
            </p>
          )}
          <div className="flex items-center gap-3 flex-wrap">
            <p className="text-sm text-gray-500 mr-auto">
              {photo.is_hot_confirmed === 1
                ? `该作品已确认为热门${
                    photo.hot_expires_at
                      ? `，到期时间 ${new Date(photo.hot_expires_at).toLocaleString('zh-CN')}`
                      : ''
                  }，不可召回`
                : '审核纠错：召回将使照片回到待审核队列'}
            </p>
            {/* 召回：窗口内静默；超窗弹出原因必填对话框 */}
            <button
              onClick={() => handleRecall()}
              disabled={recallLoading}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-gray-300 text-white rounded-lg text-sm font-medium transition-colors"
            >
              {recallLoading ? '召回中...' : '召回'}
            </button>
            {/* 确认热门：仅用户表达热门意愿且尚未确认时显示（PRD 4.2） */}
            {photo.is_hot === 1 && photo.is_hot_confirmed !== 1 && (
              <div className="flex items-center gap-2">
                <select
                  value={hotDays}
                  onChange={(e) => setHotDays(Number(e.target.value))}
                  disabled={hotLoading}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  {[10, 15, 30, 60, 120, 360].map((days) => (
                    <option key={days} value={days}>
                      {days} 天
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleConfirmHot}
                  disabled={hotLoading}
                  className="px-4 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 text-blue-700 rounded-lg text-sm font-medium transition-colors"
                >
                  {hotLoading ? '提交中...' : '确认热门'}
                </button>
              </div>
            )}
            {/* 分配/转移：仅 super/zone_master 展示（分配对象列表接口权限） */}
            {canAssign && assignees.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  <option value="">分配/转移给审核员...</option>
                  {assignees.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name || a.username}（{a.role === 'zone_master' ? '总审核' : '审核员'} · {a.zone || '-'}）
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleAssign}
                  disabled={!assigneeId || assignLoading}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-800 rounded-lg text-sm font-medium transition-colors"
                >
                  {assignLoading ? '分配中...' : '分配'}
                </button>
              </div>
            )}
            {/* 精品图：审核端显式设置/取消首页精品图（V4.16.0，前置条件为用户推荐意愿） */}
            {photo.is_hot === 1 ? (
              <button
                onClick={() => void handleToggleFeatured()}
                disabled={featuredLoading}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 ${
                  photo.is_featured === 1
                    ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700'
                    : 'border-gray-300 bg-white hover:bg-gray-50 text-gray-700'
                }`}
              >
                <Star className={`w-4 h-4 ${photo.is_featured === 1 ? 'fill-amber-500 text-amber-500' : ''}`} />
                {featuredLoading ? '提交中...' : photo.is_featured === 1 ? '取消精品图' : '设为精品图'}
              </button>
            ) : (
              <span className="text-xs text-gray-400">上传者未勾选推荐意愿，不可设为精品图</span>
            )}
            {/* 审核端删除：仅已过审作品可删（PRD 7.2），两级确认 */}
            <button
              onClick={() => void handleDeletePhoto()}
              disabled={deleteLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 rounded-lg text-sm font-medium transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              {deleteLoading ? '删除中...' : '删除作品'}
            </button>
          </div>
        </div>
      )}

      {/* 底部操作栏 */}
      {photo.status === 'pending' && (
        <div className="sticky bottom-0 mt-8 py-4 bg-white border-t border-gray-200">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm text-gray-500">
                请仔细查看照片内容和元数据后再进行审核操作
              </p>
              {/* V4.16.0：审核通过时可同步设为精品图，仅上传者勾选推荐意愿时可选 */}
              {photo.is_hot === 1 ? (
                <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={featuredOnApprove}
                    onChange={(e) => setFeaturedOnApprove(e.target.checked)}
                    disabled={actionLoading}
                    className="h-4 w-4 accent-amber-500"
                  />
                  通过时设为首页精品图
                </label>
              ) : (
                <p className="text-xs text-gray-400">上传者未勾选推荐意愿，不可设为精品图</p>
              )}
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setShowRejectModal(true)}
                disabled={actionLoading || !metaValid}
                className="px-6 py-2.5 bg-red-600 hover:bg-red-700 disabled:bg-gray-300 text-white rounded-lg font-medium transition-colors flex items-center gap-2"
              >
                <X className="w-4 h-4" />
                拒绝
              </button>
              <button
                onClick={handleApprove}
                disabled={actionLoading || !metaValid}
                className="px-6 py-2.5 bg-green-600 hover:bg-green-700 disabled:bg-gray-300 text-white rounded-lg font-medium transition-colors flex items-center gap-2"
              >
                <Check className="w-4 h-4" />
                通过
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 拒绝弹窗 */}
      {showRejectModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
          onClick={() => {
            if (!actionLoading) setShowRejectModal(false);
          }}
        >
          <div
            className="bg-white rounded-xl max-w-md w-full mx-4 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-800 mb-4">拒绝照片</h3>
            <p className="text-sm text-gray-600 mb-4">
              请填写拒绝理由，将告知上传者：
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="w-full h-32 p-3 border border-gray-300 rounded-lg text-gray-800 resize-none focus:outline-none focus:ring-2 focus:ring-red-500"
              placeholder="请输入拒绝原因..."
            />
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setShowRejectModal(false)}
                disabled={actionLoading}
                className="flex-1 py-2 bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-800 rounded-lg transition-colors"
              >
                取消
              </button>
              <button
                onClick={handleReject}
                disabled={!rejectReason.trim() || actionLoading || !metaValid}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-300 text-white rounded-lg transition-colors"
              >
                {actionLoading ? '提交中...' : '确认拒绝'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 超窗召回原因弹窗（V4.0.0）：400 REASON_REQUIRED 触发，原因必填后重发召回 */}
      {showRecallModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
          onClick={() => {
            if (!recallLoading) setShowRecallModal(false);
          }}
        >
          <div
            className="bg-white rounded-xl max-w-md w-full mx-4 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-800 mb-2">填写召回原因</h3>
            <p className="text-sm text-gray-600 mb-4">
              已超出静默召回时限，召回将通知作品所有者，请填写召回原因：
            </p>
            <textarea
              value={recallReason}
              onChange={(e) => setRecallReason(e.target.value)}
              className="w-full h-28 p-3 border border-gray-300 rounded-lg text-gray-800 resize-none focus:outline-none focus:ring-2 focus:ring-blue-700"
              placeholder="请输入召回原因，例如：误判..."
            />
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setShowRecallModal(false)}
                disabled={recallLoading}
                className="flex-1 py-2 bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-800 rounded-lg transition-colors"
              >
                取消
              </button>
              <button
                onClick={() => handleRecall(recallReason)}
                disabled={!recallReason.trim() || recallLoading}
                className="flex-1 py-2 bg-blue-700 hover:bg-blue-800 disabled:bg-gray-300 text-white rounded-lg transition-colors"
              >
                {recallLoading ? '提交中...' : '确认召回'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 状态徽章组件 */
function StatusBadge({ status }: { status: string }) {
  const config: Record<string, { text: string; className: string }> = {
    pending: {
      text: '待审核',
      className: 'bg-yellow-100 text-yellow-700 border-yellow-200',
    },
    approved: {
      text: '已通过',
      className: 'bg-green-100 text-green-700 border-green-200',
    },
    rejected: {
      text: '已拒绝',
      className: 'bg-red-100 text-red-700 border-red-200',
    },
  };
  const item = config[status] || config.pending;
  return (
    <span
      className={`px-3 py-1 rounded-full text-sm font-medium border ${item.className}`}
    >
      {item.text}
    </span>
  );
}

/** 信息卡片组件 */
function InfoCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl p-4 bg-gray-50 border border-gray-100">
      <h3 className="text-sm font-medium text-gray-800 mb-3 flex items-center gap-2">
        {icon}
        {title}
      </h3>
      {children}
    </div>
  );
}

/** 信息行组件 */
function InfoRow({
  label,
  value,
  icon,
  multiline,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
  multiline?: boolean;
}) {
  return (
    <div className={multiline ? 'col-span-2' : ''}>
      <span className="text-gray-500 text-xs block mb-0.5 flex items-center gap-1">
        {icon}
        {label}
      </span>
      <span className="text-gray-800 text-sm break-words">
        {value || '-'}
      </span>
    </div>
  );
}

/** 缩略图按钮组件 */
function ThumbButton({
  src,
  active,
  onClick,
  label,
  authToken,
}: {
  src: string;
  active: boolean;
  onClick: () => void;
  label: string;
  authToken?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex-shrink-0 w-20 h-20 rounded-lg overflow-hidden border-2 transition-all ${
        active ? 'border-blue-700 ring-2 ring-blue-200' : 'border-gray-200 hover:border-gray-300'
      }`}
    >
      <CachedImage
        src={src}
        alt={label}
        authToken={authToken}
        cacheEnabled={false}
        className="w-full h-full object-cover"
      />
    </button>
  );
}