import { describe, expect, it } from 'vitest';
import { buildExifRows } from './exifFormat';

describe('小工具 F：EXIF 展示行整理', () => {
  it('典型相机 EXIF 整理为 9 行', () => {
    const rows = buildExifRows({
      Make: 'Canon ',
      Model: ' EOS R6',
      LensModel: 'RF100-500mm F4.5-7.1 L IS USM',
      FNumber: 5.6,
      ExposureTime: 1 / 1000,
      ISO: 800,
      FocalLength: 500,
      FocalLengthIn35mmFormat: 500,
      DateTimeOriginal: '2026:01:01 12:00:00',
      ExifImageWidth: 6000,
      ExifImageHeight: 4000,
      latitude: 39.9042,
      longitude: 116.4074,
    });
    const map = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(map['相机']).toBe('Canon EOS R6');
    expect(map['镜头']).toBe('RF100-500mm F4.5-7.1 L IS USM');
    expect(map['光圈']).toBe('f/5.6');
    expect(map['快门']).toBe('1/1000 s');
    expect(map['ISO']).toBe('800');
    expect(map['焦距']).toBe('500 mm');
    expect(map['等效焦距（35mm）']).toBe('500 mm');
    expect(map['拍摄时间']).toBe('2026:01:01 12:00:00');
    expect(map['尺寸']).toBe('6000 × 4000');
    expect(map['GPS']).toBe('39.90420, 116.40740');
  });

  it('空对象 / 缺失字段：不产生空行', () => {
    expect(buildExifRows({})).toEqual([]);
    const rows = buildExifRows({ Make: 'Nikon' });
    expect(rows).toEqual([{ label: '相机', value: 'Nikon' }]);
  });

  it('长曝光 ≥1s 用秒显示；ISO 兼容 ISOSpeedRatings', () => {
    const rows = buildExifRows({ ExposureTime: 2, ISOSpeedRatings: 100 });
    const map = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(map['快门']).toBe('2 s');
    expect(map['ISO']).toBe('100');
  });

  it('非法数值不显示（NaN / 0 曝光）', () => {
    const rows = buildExifRows({ FNumber: Number.NaN, ExposureTime: 0, FocalLength: Number.POSITIVE_INFINITY });
    expect(rows).toEqual([]);
  });
});
