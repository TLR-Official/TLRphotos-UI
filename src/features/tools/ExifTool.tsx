/**
 * @file ExifTool.tsx — 小工具 F「照片 EXIF 查看器」（V4.18.0）
 * @description
 *  本地选图 → exifr（已装依赖，MIT）动态 import → 解析拍摄参数并展示。
 *  全程不上传、不发网络请求、不落库；对象 URL 用完即 revoke。
 *  HEIC/HEIF 只解析元数据，不做预览。
 */

import { useEffect, useRef, useState } from 'react';
import { buildExifRows, type ExifRow } from './exifFormat';

export function ExifTool() {
  const [rows, setRows] = useState<ExifRow[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [heic, setHeic] = useState(false);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  const handleFile = async (file: File | undefined) => {
    setError('');
    setRows(null);
    setFileName(file?.name ?? '');
    setHeic(false);

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
      setPreviewUrl(null);
    }
    if (!file) return;

    const lower = file.name.toLowerCase();
    const isHeic = lower.endsWith('.heic') || lower.endsWith('.heif') || file.type.includes('heic') || file.type.includes('heif');
    setHeic(isHeic);

    // 仅对浏览器能直接显示的图片做预览（HEIC 不预览）
    if (!isHeic && file.type.startsWith('image/')) {
      try {
        const url = URL.createObjectURL(file);
        objectUrlRef.current = url;
        setPreviewUrl(url);
      } catch {
        // 预览失败不影响解析
      }
    }

    setLoading(true);
    try {
      const exifr = await import('exifr');
      const parsed = await exifr.parse(file);
      if (!parsed || typeof parsed !== 'object') {
        setRows([]);
        return;
      }
      setRows(buildExifRows(parsed as Record<string, unknown>));
    } catch {
      setError('无法解析这个文件：它可能不是图片，或不含可读取的 EXIF 信息。');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">选择本地照片</span>
          <input
            type="file"
            accept="image/*,.heic,.heif,.tif,.tiff"
            onChange={(e) => handleFile(e.target.files?.[0])}
            className="mt-2 block w-full text-sm text-gray-700 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-blue-700 file:text-white hover:file:bg-blue-800 file:min-h-[44px]"
          />
        </label>
        <p className="mt-2 text-xs text-gray-400">
          文件只在本机浏览器内读取，不会上传、不会保存。
        </p>
      </div>

      {loading && <p className="text-sm text-gray-500 mb-4">正在读取 EXIF…</p>}

      {!loading && heic && (
        <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800 mb-4">
          HEIC / HEIF 只解析元数据（EXIF/GPS），不显示预览。
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 mb-4">
          {error}
        </div>
      )}

      {previewUrl && (
        <div className="mb-6">
          <div className="text-sm font-medium text-gray-700 mb-2">{fileName}</div>
          <img
            src={previewUrl}
            alt={fileName || '照片预览'}
            className="max-h-80 rounded-lg border border-gray-100 object-contain"
          />
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.label} className={i % 2 ? 'bg-gray-50/60' : 'bg-white'}>
                  <td className="px-4 py-2.5 text-gray-500 w-40">{r.label}</td>
                  <td className="px-4 py-2.5 text-gray-900 font-medium break-all">{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows && rows.length === 0 && !loading && (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
          这张图片里没有找到可显示的 EXIF 信息（可能已被压缩软件清除，或是截图）。
        </div>
      )}
    </div>
  );
}
