import { describe, expect, it } from 'vitest';
import {
  ND_FACTORS,
  applyNd,
  ev100FromSettings,
  evFromSettings,
  formatShutter,
  freezeShutterSeconds,
  handheldMinShutterSeconds,
  ndStops,
  nearestCommonShutter,
  sunny16,
} from './exposure';

describe('小工具 C：曝光 / 快门速算（V4.19.0 U2）', () => {
  it('EV = log2(N²/t)：f/16 + 1/125 s → 14.97；f/2.8 + 1/500 s → 11.94', () => {
    expect(evFromSettings(16, 1 / 125)).toBeCloseTo(14.97, 2);
    expect(evFromSettings(2.8, 1 / 500)).toBeCloseTo(11.94, 2);
    expect(evFromSettings(1, 1)).toBe(0); // EV 0 = f/1.0、1 s
  });

  it('EV100 = EV − log2(ISO/100)：ISO 400 + f/2.8 + 1/500 → 9.94', () => {
    expect(ev100FromSettings(2.8, 1 / 500, 400)).toBeCloseTo(9.94, 2);
    expect(ev100FromSettings(16, 1 / 125, 100)).toBeCloseTo(14.97, 2);
    expect(ev100FromSettings(16, 1 / 400, 400)).toBeCloseTo(14.64, 1);
  });

  it('Sunny 16：f/16、快门 ≈ 1/ISO；ISO 100 取最近档 1/125', () => {
    expect(sunny16(100)).toEqual({ aperture: 16, shutterSeconds: 0.01 });
    expect(sunny16(400).shutterSeconds).toBe(0.0025);
    expect(formatShutter(nearestCommonShutter(1 / 100))).toBe('1/125 s');
    expect(formatShutter(nearestCommonShutter(1 / 400))).toBe('1/500 s');
  });

  it('ND 换算：ND1024 = 10 档，1/125 s → 8.192 s', () => {
    expect(ndStops(1024)).toBe(10);
    expect(ndStops(2)).toBe(1);
    expect(applyNd(1 / 125, 1024)).toBeCloseTo(8.192, 3);
    expect(formatShutter(applyNd(1 / 125, 1024))).toBe('8.19 s');
    expect([...ND_FACTORS]).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]);
  });

  it('Brisk 冻结运动：V=1.25 m/s、F=200 mm、D=10 m → N ≥ 1250 → 1/1250 s', () => {
    const s = freezeShutterSeconds(200, 1.25, 10);
    expect(s).not.toBeNull();
    expect(1 / s!).toBeCloseTo(1250, 0);
    expect(formatShutter(s)).toBe('1/1250 s');
  });

  it('Brisk 小画幅：裁切系数放大所需快门（crop=1.5 → N 乘 1.5）', () => {
    const full = freezeShutterSeconds(200, 10, 50, 1)!;
    const crop = freezeShutterSeconds(200, 10, 50, 1.5)!;
    expect(1 / full).toBeCloseTo(2000, 0);
    expect(1 / crop).toBeCloseTo(3000, 0);
  });

  it('手持安全快门 = 1/(焦距×裁切系数)：200mm → 1/200 s；200mm + 1.5× → 1/300 s', () => {
    expect(handheldMinShutterSeconds(200, 1)).toBeCloseTo(1 / 200, 6);
    expect(handheldMinShutterSeconds(200, 1.5)).toBeCloseTo(1 / 300, 6);
    expect(formatShutter(handheldMinShutterSeconds(200, 1))).toBe('1/200 s');
  });

  it('非法输入：0 / 负数 / NaN → null 或 —', () => {
    expect(freezeShutterSeconds(200, 0, 10)).toBeNull();
    expect(freezeShutterSeconds(200, 10, -5)).toBeNull();
    expect(freezeShutterSeconds(Number.NaN, 10, 10)).toBeNull();
    expect(handheldMinShutterSeconds(0)).toBeNull();
    expect(formatShutter(null)).toBe('—');
    expect(formatShutter(Number.NaN)).toBe('—');
    expect(nearestCommonShutter(0)).toBeNull();
  });
});
