import { describe, expect, it } from 'vitest';
import {
  QUICK_FOCALS,
  SENSOR_PRESETS,
  anglesOfView,
  coverageAtDistance,
  cropFactor,
  equivalentFocal,
  fillDistance,
  getSensorPreset,
  isValidFocal,
  isValidObjectWidth,
} from './lensFov';

describe('小工具 B：镜头视场 / 拍摄距离（V4.19.0 U1）', () => {
  it('14 条传感器预设，每条都有 id / name / w / h', () => {
    expect(SENSOR_PRESETS).toHaveLength(14);
    for (const s of SENSOR_PRESETS) {
      expect(s.id).toBeTruthy();
      expect(s.name).toBeTruthy();
      expect(s.w).toBeGreaterThan(0);
      expect(s.h).toBeGreaterThan(0);
    }
    expect(getSensorPreset('ff').w).toBe(36);
    expect(getSensorPreset('nope').id).toBe('ff');
  });

  it('50mm 全画幅：39.6° / 27.0° / 46.8°，等效 50 mm，裁切 1.00×', () => {
    const a = anglesOfView(36, 24, 50);
    expect(a.h).toBeCloseTo(39.6, 1);
    expect(a.v).toBeCloseTo(27.0, 1);
    expect(a.d).toBeCloseTo(46.8, 1);
    expect(equivalentFocal(50, 36, 24)).toBeCloseTo(50, 1);
    expect(cropFactor(36, 24)).toBeCloseTo(1.0, 2);
  });

  it('400mm Canon APS-C：3.2° / 2.1° / 3.8°，等效约 645 mm', () => {
    const a = anglesOfView(22.3, 14.9, 400);
    expect(a.h).toBeCloseTo(3.2, 1);
    expect(a.v).toBeCloseTo(2.1, 1);
    expect(a.d).toBeCloseTo(3.8, 1);
    expect(equivalentFocal(400, 22.3, 14.9)).toBeCloseTo(645, 0);
    expect(cropFactor(22.3, 14.9)).toBeCloseTo(1.61, 2);
  });

  it('填满画面距离：37.5 m 宽 + 50mm 全画幅 → 约 52.1 m', () => {
    expect(fillDistance(37.5, 50, 36)).toBeCloseTo(52.1, 1);
    expect(fillDistance(37.5, 400, 36)).toBeCloseTo(416.7, 1);
  });

  it('距离处覆盖尺寸：100 m 处 50mm 全画幅 → 72 m × 48 m', () => {
    expect(coverageAtDistance(100, 50, 36)).toBeCloseTo(72, 5);
    expect(coverageAtDistance(100, 50, 24)).toBeCloseTo(48, 5);
  });

  it('快捷焦距 8 个', () => {
    expect([...QUICK_FOCALS]).toEqual([14, 24, 35, 50, 85, 135, 200, 400]);
  });

  it('输入校验：焦距 4–2000、目标宽 ≥0.1；NaN / 负数 / 过界均不合法', () => {
    expect(isValidFocal(50)).toBe(true);
    expect(isValidFocal(4)).toBe(true);
    expect(isValidFocal(2000)).toBe(true);
    expect(isValidFocal(3.9)).toBe(false);
    expect(isValidFocal(0)).toBe(false);
    expect(isValidFocal(-10)).toBe(false);
    expect(isValidFocal(Number.NaN)).toBe(false);
    expect(isValidObjectWidth(37.5)).toBe(true);
    expect(isValidObjectWidth(0)).toBe(false);
    expect(isValidObjectWidth(Number.NaN)).toBe(false);
  });

  it('手机小底：1/2.3″ 的裁切系数约 5.65', () => {
    const phone = getSensorPreset('phone_23');
    expect(cropFactor(phone.w, phone.h)).toBeCloseTo(5.65, 1);
  });
});
