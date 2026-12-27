/**
 * @file exifFormat.ts — 把 exifr 解析结果整理成展示行（V4.18.0）
 * @description
 *  纯函数，供 ExifTool 组件与单元测试共用。
 */

export interface ExifRow {
  label: string;
  value: string;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function fmtExposure(v: unknown): string | null {
  if (!isFiniteNumber(v) || v <= 0) return null;
  if (v >= 1) return `${Number(v.toFixed(1))} s`;
  return `1/${Math.round(1 / v)} s`;
}

function fmtFocal(v: unknown): string | null {
  if (!isFiniteNumber(v)) return null;
  return `${Number(v.toFixed(1))} mm`;
}

function fmtDateTime(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())} ${p(v.getHours())}:${p(v.getMinutes())}:${p(v.getSeconds())}`;
  }
  if (typeof v === 'string' && v.trim()) return v.trim();
  return null;
}

/** 把 exifr 的解析结果整理成要展示的行（缺失字段不出现） */
export function buildExifRows(data: Record<string, unknown>): ExifRow[] {
  const rows: ExifRow[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) rows.push({ label, value });
  };

  const make = typeof data.Make === 'string' ? data.Make.trim() : '';
  const model = typeof data.Model === 'string' ? data.Model.trim() : '';
  const camera = [make, model].filter(Boolean).join(' ');
  add('相机', camera || null);

  const lens = typeof data.LensModel === 'string' ? data.LensModel.trim() : '';
  if (lens) add('镜头', lens);

  if (isFiniteNumber(data.FNumber)) add('光圈', `f/${Number(data.FNumber.toFixed(1))}`);
  add('快门', fmtExposure(data.ExposureTime));
  if (isFiniteNumber(data.ISO)) add('ISO', String(Math.round(data.ISO)));
  else if (isFiniteNumber(data.ISOSpeedRatings)) add('ISO', String(Math.round(data.ISOSpeedRatings)));
  add('焦距', fmtFocal(data.FocalLength));
  if (isFiniteNumber(data.FocalLengthIn35mmFormat)) {
    add('等效焦距（35mm）', `${Number(data.FocalLengthIn35mmFormat.toFixed(0))} mm`);
  }

  add('拍摄时间', fmtDateTime(data.DateTimeOriginal) ?? fmtDateTime(data.CreateDate));

  const w = (data.ExifImageWidth ?? data.ImageWidth) as unknown;
  const h = (data.ExifImageHeight ?? data.ImageHeight) as unknown;
  if (isFiniteNumber(w) && isFiniteNumber(h)) add('尺寸', `${Math.round(w)} × ${Math.round(h)}`);

  if (isFiniteNumber(data.latitude) && isFiniteNumber(data.longitude)) {
    add('GPS', `${data.latitude.toFixed(5)}, ${data.longitude.toFixed(5)}`);
  }

  return rows;
}
