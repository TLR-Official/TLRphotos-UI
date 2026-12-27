/**
 * @file UploadCheckTool.tsx — 小工具 H「上传前图片自检」（V4.19.0 U4）
 * @description
 *  本地选图 → 硬约束（格式 JPG/PNG/WebP/HEIC/HEIF、≤50MB）+ 建议信息（尺寸、宽高比、EXIF 方向）。
 *  JPG/PNG/WebP 用浏览器解码取尺寸；HEIC 不预览，回退 exifr 读 ExifImageWidth/Height（读不到就提示）。
 *  全程只在本机读取，不上传、不发任何网络请求。
 *  规则 PDF 没有分辨率 / 比例要求 → 尺寸与比例只给建议提示，不判定「违规」。
 */

import { useEffect, useRef, useState } from 'react';
import {
  aspectRatioLabel,
  checkFileBasics,
  formatFileSize,
  getExtension,
  isHeicFile,
  orientationLabel,
  orientationShape,
} from './uploadCheck';

interface View {
  name: string;
  size: number;
  ext: string;
  errors: string[];
  warnings: string[];
  width: number;
  height: number;
  /** 尺寸来源说明 */
  dimFrom: string;
  orientation: number | null;
  heic: boolean;
  previewUrl: string | null;
}

function readImageDims(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function UploadCheckTool() {
  const [view, setView] = useState<View | null>(null);
  const [loading, setLoading] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const handleFile = async (file: File | undefined) => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setView(null);
    if (!file) return;

    const basics = checkFileBasics({ name: file.name, type: file.type, size: file.size });
    const heic = isHeicFile(file.name, file.type);
    const ext = getExtension(file.name);

    if (basics.errors.length > 0) {
      setView({ name: file.name, size: file.size, ext, errors: basics.errors, warnings: basics.warnings, width: 0, height: 0, dimFrom: '', orientation: null, heic, previewUrl: null });
      return;
    }

    setLoading(true);
    try {
      let width = 0;
      let height = 0;
      let dimFrom = '';
      let previewUrl: string | null = null;
      let orientation: number | null = null;

      if (!heic) {
        const url = URL.createObjectURL(file);
        urlRef.current = url;
        previewUrl = url;
        const dims = await readImageDims(url);
        if (dims) {
          width = dims.w;
          height = dims.h;
          dimFrom = '浏览器解码';
        }
      }

      // EXIF：方向标签；HEIC 的尺寸回退（exifr 已装依赖，动态 import）
      try {
        const exifr = (await import('exifr')).default;
        const parsed = await exifr.parse(file);
        if (parsed && typeof parsed === 'object') {
          const p = parsed as Record<string, unknown>;
          if (typeof p.Orientation === 'number') orientation = p.Orientation;
          if (!width) {
            const w = (p.ExifImageWidth ?? p.ImageWidth) as unknown;
            const h = (p.ExifImageHeight ?? p.ImageHeight) as unknown;
            if (typeof w === 'number' && w > 0 && typeof h === 'number' && h > 0) {
              width = w;
              height = h;
              dimFrom = 'EXIF 元数据';
            }
          }
        }
      } catch {
        // 解析失败不影响硬约束自检
      }

      if (heic && !width) dimFrom = 'HEIC 浏览器未解码，未能从 EXIF 读到尺寸';

      setView({
        name: file.name,
        size: file.size,
        ext,
        errors: basics.errors,
        warnings: basics.warnings,
        width,
        height,
        dimFrom,
        orientation,
        heic,
        previewUrl,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">选择本地图片</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
            onChange={(e) => handleFile(e.target.files?.[0])}
            className="mt-2 block w-full text-sm text-gray-700 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-blue-700 file:text-white hover:file:bg-blue-800 file:min-h-[44px]"
          />
        </label>
        <p className="mt-2 text-xs text-gray-400">只在本机浏览器里读取，不会上传、不会保存。</p>
      </div>

      {loading && <p className="text-sm text-gray-500 mb-4">正在检查图片…</p>}

      {view && (
        <>
          <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
            <div className="text-sm font-medium text-gray-700 mb-3 break-all">{view.name}</div>

            {/* 硬约束 */}
            {view.errors.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                ✓ 格式与大小通过：.{view.ext || '?'} · {formatFileSize(view.size)}（规则硬约束：JPG / PNG / WebP / HEIC / HEIF，≤ 50MB）
              </div>
            ) : (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                ✗ 上传前请先处理：
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {view.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}

            {view.errors.length === 0 && (
              <table className="mt-4 w-full text-sm">
                <tbody>
                  {[
                    ['大小', formatFileSize(view.size)],
                    ['尺寸', view.width > 0 ? `${view.width} × ${view.height} px` : '无法读取尺寸'],
                    ['宽高比', view.width > 0 ? aspectRatioLabel(view.width, view.height) : '—'],
                    ['画幅', view.width > 0 ? orientationShape(view.width, view.height) : '—'],
                    ['EXIF 方向', orientationLabel(view.orientation)],
                  ].map(([k, v], i) => (
                    <tr key={k} className={i % 2 ? 'bg-gray-50/60' : 'bg-white'}>
                      <td className="px-4 py-2.5 text-gray-500 w-32">{k}</td>
                      <td className="px-4 py-2.5 text-gray-900 font-medium tabular-nums">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {view.errors.length === 0 && view.dimFrom && (
              <p className="mt-2 text-xs text-gray-400">尺寸来源：{view.dimFrom}。</p>
            )}
            {view.heic && view.errors.length === 0 && (
              <p className="mt-2 text-xs text-blue-700">HEIC / HEIF：只读取元数据，不显示预览；上传规则允许该格式。</p>
            )}
            {view.warnings.map((w) => (
              <p key={w} className="mt-2 text-xs text-amber-700">
                提醒：{w}
              </p>
            ))}
          </div>

          {view.previewUrl && (
            <div className="mb-6">
              <div className="text-sm font-medium text-gray-700 mb-2">预览</div>
              <img src={view.previewUrl} alt={view.name} className="max-h-80 rounded-lg border border-gray-100 object-contain" />
            </div>
          )}

          <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-xs text-blue-800 leading-relaxed">
            说明：上传规则只对「格式」与「文件大小（≤ 50MB）」作硬性要求，<b>没有最小分辨率、长宽比或横竖图限制</b>。
            上面的尺寸、宽高比、EXIF 方向只是帮你自查的参考信息，不构成违规判定；最终以审核为准。
          </div>
        </>
      )}
    </div>
  );
}
