import { describe, expect, it } from 'vitest';
import {
  MAX_UPLOAD_BYTES,
  aspectRatioLabel,
  checkFileBasics,
  formatFileSize,
  getExtension,
  isHeicFile,
  orientationLabel,
  orientationShape,
} from './uploadCheck';

describe('小工具 H：上传前自检的纯函数（V4.19.0 U4）', () => {
  it('50MB 边界：恰好 50MB 通过，+1 字节拒绝', () => {
    expect(checkFileBasics({ name: 'a.jpg', type: 'image/jpeg', size: MAX_UPLOAD_BYTES }).errors).toEqual([]);
    const over = checkFileBasics({ name: 'a.jpg', type: 'image/jpeg', size: MAX_UPLOAD_BYTES + 1 });
    expect(over.errors.some((e) => e.includes('超过 50MB'))).toBe(true);
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
  });

  it('格式：jpg / png / webp / heic / heif 通过（按 MIME 或扩展名）；txt 拒绝', () => {
    for (const [name, type] of [
      ['a.jpg', 'image/jpeg'],
      ['b.png', 'image/png'],
      ['c.webp', 'image/webp'],
      ['d.heic', 'image/heic'],
      ['e.heif', 'image/heif'],
      ['F.HEIC', 'image/heic'],
      ['g.jpeg', 'image/jpeg'],
    ] as const) {
      expect(checkFileBasics({ name, type, size: 1000 }).errors).toEqual([]);
    }
    const bad = checkFileBasics({ name: 'a.txt', type: 'text/plain', size: 1000 });
    expect(bad.errors.some((e) => e.includes('不支持的格式'))).toBe(true);
    const bad2 = checkFileBasics({ name: 'a.pdf', type: 'application/pdf', size: 1000 });
    expect(bad2.errors.length).toBeGreaterThan(0);
  });

  it('MIME 为空 / octet-stream 时按扩展名放行；0 字节算异常', () => {
    expect(checkFileBasics({ name: 'x.jpg', type: '', size: 10 }).errors).toEqual([]);
    expect(checkFileBasics({ name: 'x.jpg', type: 'application/octet-stream', size: 10 }).errors).toEqual([]);
    expect(checkFileBasics({ name: 'x.jpg', type: 'image/jpeg', size: 0 }).errors.some((e) => e.includes('异常'))).toBe(true);
  });

  it('getExtension / isHeicFile', () => {
    expect(getExtension('A.JPG')).toBe('jpg');
    expect(getExtension('noext')).toBe('');
    expect(isHeicFile('a.heic', 'image/heic')).toBe(true);
    expect(isHeicFile('a.jpg', 'image/jpeg')).toBe(false);
  });

  it('formatFileSize：B / KB / MB', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(50 * 1024 * 1024)).toBe('50.00 MB');
    expect(formatFileSize(Number.NaN)).toBe('—');
  });

  it('aspectRatioLabel：1920×1080 → 16:9；4032×3024 → 4:3；方形', () => {
    expect(aspectRatioLabel(1920, 1080)).toBe('16:9（1920 × 1080）');
    expect(aspectRatioLabel(4032, 3024)).toBe('4:3（4032 × 3024）');
    expect(aspectRatioLabel(3024, 4032)).toBe('3:4（3024 × 4032）');
    expect(aspectRatioLabel(100, 100)).toBe('1:1（100 × 100）');
    expect(aspectRatioLabel(0, 100)).toBe('—');
  });

  it('orientationLabel：1 正常 / 6 需旋转 90° / 8 逆时针 90° / null 未读取', () => {
    expect(orientationLabel(1)).toBe('正常方向（1）');
    expect(orientationLabel(6)).toContain('顺时针旋转 90°');
    expect(orientationLabel(8)).toContain('逆时针旋转 90°');
    expect(orientationLabel(null)).toContain('未读取到');
    expect(orientationLabel(99)).toContain('未知方向');
  });

  it('orientationShape：横幅 / 竖幅 / 方形', () => {
    expect(orientationShape(1920, 1080)).toBe('横幅');
    expect(orientationShape(1080, 1920)).toBe('竖幅');
    expect(orientationShape(100, 100)).toBe('方形');
  });
});
