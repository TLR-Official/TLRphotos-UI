/**
 * @file uploadCheck.ts — H 上传前图片自检的纯函数（V4.19.0 U4）
 * @description
 *  硬约束（与上传页 / 后端一致）：格式 JPG / PNG / WebP / HEIC / HEIF，大小 ≤ 50 MB。
 *  「尺寸 / 比例 / EXIF 方向」只是建议性提示——上传规则没有最小分辨率、长宽比要求，
 *  不得宣称用户「违规」。
 */

/** 50 MB（字节） */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** 允许的扩展名（小写，无点） */
export const ALLOWED_UPLOAD_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'] as const;

/** 允许的 MIME */
export const ALLOWED_UPLOAD_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

/** 取小写扩展名（无扩展名返回 ''） */
export function getExtension(name: string): string {
  const base = name.trim().toLowerCase();
  const i = base.lastIndexOf('.');
  if (i < 0 || i === base.length - 1) return '';
  return base.slice(i + 1);
}

/** 是否 HEIC / HEIF（按扩展名或 MIME） */
export function isHeicFile(name: string, type: string): boolean {
  const ext = getExtension(name);
  const t = type.toLowerCase();
  return ext === 'heic' || ext === 'heif' || t.includes('heic') || t.includes('heif');
}

export interface UploadCheckBasics {
  name: string;
  type: string;
  size: number;
}

export interface UploadCheckResult {
  /** 硬约束不通过项（格式 / 大小） */
  errors: string[];
  /** 提醒（不阻断） */
  warnings: string[];
  /** 小写扩展名 */
  ext: string;
}

/**
 * 只检查硬约束（格式 + 大小）。
 * 格式判定：MIME 在白名单 或 扩展名在白名单（MIME 为空 / 为 application/octet-stream 时按扩展名放行）。
 */
export function checkFileBasics(file: UploadCheckBasics): UploadCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const ext = getExtension(file.name || '');
  const type = (file.type || '').toLowerCase();
  const extOk = (ALLOWED_UPLOAD_EXTS as readonly string[]).includes(ext);
  const mimeOk = (ALLOWED_UPLOAD_MIMES as readonly string[]).includes(type);
  const genericMime = !type || type === 'application/octet-stream';

  if (!(mimeOk || (extOk && genericMime))) {
    errors.push(
      `不支持的格式${ext ? `（.${ext}）` : ''}：仅支持 JPG、PNG、WebP、HEIC / HEIF。`,
    );
  } else if (mimeOk && extOk) {
    // 扩展名与 MIME 明显不一致时只给提醒（浏览器的 type 由系统按扩展名映射，可能不准）
    const heicByExt = ext === 'heic' || ext === 'heif';
    const heicByMime = type.includes('heic') || type.includes('heif');
    if (heicByExt !== heicByMime && ext !== 'jpg' && ext !== 'jpeg') {
      warnings.push('扩展名与浏览器识别的文件类型不一致，请确认文件没有改过后缀。');
    }
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    errors.push('文件大小异常（0 字节或无法读取）。');
  } else if (file.size > MAX_UPLOAD_BYTES) {
    errors.push(`文件大小超过 50MB（当前 ${formatFileSize(file.size)}）。请压缩后再上传。`);
  }

  return { errors, warnings, ext };
}

/** 字节 → 人类可读（如 1.2 MB） */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 宽高比约简文案：1920×1080 → 16:9；4032×3024 → 4:3（近似，仅作建议提示） */
export function aspectRatioLabel(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '—';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.round(width), Math.round(height));
  let w = Math.round(width) / g;
  let h = Math.round(height) / g;
  // 太离谱的精确比例（如 4032:3024 = 4:3 恰好是简的；但 4288×2848 = 67:... ）→ 用常见近似
  const COMMON: [number, number, string][] = [
    [1, 1, '1:1'],
    [3, 2, '3:2'],
    [2, 3, '2:3'],
    [4, 3, '4:3'],
    [3, 4, '3:4'],
    [16, 9, '16:9'],
    [9, 16, '9:16'],
    [5, 4, '5:4'],
    [4, 5, '4:5'],
    [21, 9, '21:9'],
  ];
  const target = width / height;
  for (const [a, b, label] of COMMON) {
    if (Math.abs(target / (a / b) - 1) < 0.01) return `${label}（${width} × ${height}）`;
  }
  if (w > 50 || h > 50) {
    // 约简后仍很大 → 用小数
    return `${target.toFixed(2)} : 1（${width} × ${height}）`;
  }
  w = Math.round(w);
  h = Math.round(h);
  return `${w}:${h}（${width} × ${height}）`;
}

/** EXIF Orientation（1–8）→ 中文说明；未知返回 '—' */
export function orientationLabel(orientation: number | null | undefined): string {
  if (orientation === null || orientation === undefined) return '未读取到（按正常方向）';
  switch (orientation) {
    case 1:
      return '正常方向（1）';
    case 2:
      return '水平镜像（2）';
    case 3:
      return '旋转 180°（3）';
    case 4:
      return '垂直镜像（4）';
    case 5:
      return '顺时针 90° + 镜像（5）';
    case 6:
      return '需顺时针旋转 90° 显示（6）';
    case 7:
      return '逆时针 90° + 镜像（7）';
    case 8:
      return '需逆时针旋转 90° 显示（8）';
    default:
      return `未知方向（${orientation}）`;
  }
}

/** 画面方向（横幅 / 竖幅 / 方形） */
export function orientationShape(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '—';
  if (Math.abs(width - height) < 1e-9) return '方形';
  return width > height ? '横幅' : '竖幅';
}
