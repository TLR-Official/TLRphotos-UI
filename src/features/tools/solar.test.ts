import { describe, expect, it } from 'vitest';
import {
  buildTimelineBands,
  computeSunDay,
  formatClock,
  getSunPositionNow,
  minutesOfDayInZone,
} from './solar';

describe('小工具 A：太阳时刻计算', () => {
  it('北京 2026-12-27：日出约 07:34、日落约 16:54、正午高度角约 26.6°', () => {
    const sun = computeSunDay('2026-12-27', 40.0799, 116.6031, 480);
    expect(sun).not.toBeNull();
    const sr = minutesOfDayInZone(sun!.sunrise!, 'Asia/Shanghai');
    const ss = minutesOfDayInZone(sun!.sunset!, 'Asia/Shanghai');
    expect(sr).toBeGreaterThanOrEqual(7 * 60 + 25);
    expect(sr).toBeLessThanOrEqual(7 * 60 + 45);
    expect(ss).toBeGreaterThanOrEqual(16 * 60 + 45);
    expect(ss).toBeLessThanOrEqual(17 * 60 + 5);
    expect(sun!.noonAltitude).toBeGreaterThan(25);
    expect(sun!.noonAltitude).toBeLessThan(28);
    expect(formatClock(sun!.sunrise, 'Asia/Shanghai')).toMatch(/^07:[34]\d$/);
  });

  it('黄金/蓝调时刻顺序正确（早）', () => {
    const sun = computeSunDay('2026-12-27', 40.0799, 116.6031, 480)!;
    const dawn = sun.blueMorning.start!.getTime();
    const blueEnd = sun.blueMorning.end!.getTime();
    const goldenStart = sun.goldenMorning.start!.getTime();
    const goldenEnd = sun.goldenMorning.end!.getTime();
    const sunrise = sun.sunrise!.getTime();
    expect(dawn).toBeLessThan(sunrise);
    expect(blueEnd).toBe(goldenStart);
    expect(goldenStart).toBeLessThan(goldenEnd);
    // 黄金时刻（早）结束在日出之后
    expect(goldenEnd).toBeGreaterThan(sunrise);
  });

  it('极昼 / 极夜：alwaysUp / alwaysDown，日出日落为 null', () => {
    const up = computeSunDay('2026-06-21', 78.2232, 15.6267, 120)!;
    expect(up.alwaysUp).toBe(true);
    expect(up.sunrise).toBeNull();
    const down = computeSunDay('2026-12-21', 78.2232, 15.6267, 60)!;
    expect(down.alwaysDown).toBe(true);
    expect(down.sunrise).toBeNull();
  });

  it('非法日期返回 null，不抛错', () => {
    expect(computeSunDay('not-a-date', 40, 116, 480)).toBeNull();
    expect(computeSunDay('', 40, 116, 480)).toBeNull();
  });

  it('时间轴色带：连续覆盖 0..1440 且不重叠', () => {
    const sun = computeSunDay('2026-12-27', 40.0799, 116.6031, 480)!;
    const bands = buildTimelineBands(sun, 'Asia/Shanghai');
    expect(bands.length).toBeGreaterThan(3);
    expect(bands[0].from).toBe(0);
    expect(bands[bands.length - 1].to).toBe(1440);
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i].from).toBe(bands[i - 1].to);
    }
    expect(bands.reduce((sum, b) => sum + (b.to - b.from), 0)).toBe(1440);
    // 白天段存在
    expect(bands.some((b) => b.tone === 'day')).toBe(true);
    expect(bands.some((b) => b.tone === 'golden')).toBe(true);
  });

  it('极昼 / 极夜时间轴返回单色带', () => {
    const up = computeSunDay('2026-06-21', 78.2232, 15.6267, 120)!;
    expect(buildTimelineBands(up, 'Arctic/Longyearbyen')).toEqual([{ from: 0, to: 1440, tone: 'day' }]);
    const down = computeSunDay('2026-12-21', 78.2232, 15.6267, 60)!;
    expect(buildTimelineBands(down, 'Arctic/Longyearbyen')).toEqual([{ from: 0, to: 1440, tone: 'night' }]);
  });

  it('此刻太阳位置：北京正午高度角大于 20°', () => {
    const noonUtc = new Date(Date.UTC(2026, 11, 27, 4, 14, 0));
    const p = getSunPositionNow(40.0799, 116.6031, noonUtc);
    expect(p.altitude).toBeGreaterThan(20);
    expect(p.azimuth).toBeGreaterThanOrEqual(0);
    expect(p.azimuth).toBeLessThan(360);
  });
});
