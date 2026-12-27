import { describe, expect, it } from 'vitest';
import {
  availableTimeZones,
  formatDateTimeInZone,
  formatDateTimeUtc,
  getUtcOffsetMinutes,
  getZoneParts,
  minutesOfDayInZone,
  parseDateAndTime,
  todayInZone,
  zonedWallTimeToUtc,
} from './tzConvert';

describe('小工具 G：时区换算纯函数', () => {
  it('UTC 偏移：上海全年 +480；纽约冬夏不同（-300 / -240）', () => {
    expect(getUtcOffsetMinutes(new Date('2026-01-15T12:00:00Z'), 'Asia/Shanghai')).toBe(480);
    expect(getUtcOffsetMinutes(new Date('2026-07-15T12:00:00Z'), 'Asia/Shanghai')).toBe(480);
    expect(getUtcOffsetMinutes(new Date('2026-01-15T12:00:00Z'), 'America/New_York')).toBe(-300);
    expect(getUtcOffsetMinutes(new Date('2026-07-15T12:00:00Z'), 'America/New_York')).toBe(-240);
  });

  it('UTC → 时区：格式化输出正确', () => {
    const utc = new Date('2026-01-15T12:30:00Z');
    expect(formatDateTimeInZone(utc, 'Asia/Shanghai')).toBe('2026-01-15 20:30');
    expect(formatDateTimeUtc(utc)).toBe('2026-01-15 12:30');
  });

  it('时区墙钟 → UTC：上海 20:30 => 12:30Z', () => {
    const d = zonedWallTimeToUtc(2026, 1, 15, 20, 30, 'Asia/Shanghai');
    expect(d?.toISOString()).toBe('2026-01-15T12:30:00.000Z');
  });

  it('时区墙钟 → UTC：纽约夏令时 20:30 => 次日 00:30Z', () => {
    const d = zonedWallTimeToUtc(2026, 7, 15, 20, 30, 'America/New_York');
    expect(d?.toISOString()).toBe('2026-07-16T00:30:00.000Z');
  });

  it('夏令时空洞：纽约 2026-03-08 02:30 不存在，返回 null', () => {
    expect(zonedWallTimeToUtc(2026, 3, 8, 2, 30, 'America/New_York')).toBeNull();
  });

  it('parseDateAndTime：合法输入与非法日历日期', () => {
    expect(parseDateAndTime('2026-12-27', '07:35')).toEqual({
      year: 2026,
      month: 12,
      day: 27,
      hour: 7,
      minute: 35,
    });
    expect(parseDateAndTime('2026-02-30', '10:00')).toBeNull();
    expect(parseDateAndTime('2026-12-27', '25:00')).toBeNull();
    expect(parseDateAndTime('bad', '10:00')).toBeNull();
  });

  it('minutesOfDayInZone / getZoneParts', () => {
    const d = new Date('2026-01-15T12:30:00Z');
    expect(minutesOfDayInZone(d, 'Asia/Shanghai')).toBe(20 * 60 + 30);
    const p = getZoneParts(d, 'Asia/Shanghai');
    expect(p.year).toBe(2026);
    expect(p.hour).toBe(20);
    expect(p.minute).toBe(30);
  });

  it('todayInZone：随固定 now 改变日期', () => {
    // 2026-01-15T16:30Z 在 UTC 是 15 日，在上海（+8）是 16 日 00:30
    const now = new Date('2026-01-15T16:30:00Z');
    expect(todayInZone('UTC', now)).toBe('2026-01-15');
    expect(todayInZone('Asia/Shanghai', now)).toBe('2026-01-16');
  });

  it('availableTimeZones 含 Asia/Shanghai', () => {
    expect(availableTimeZones()).toContain('Asia/Shanghai');
  });
});
