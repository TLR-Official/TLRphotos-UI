/**
 * @file solar.ts — 小工具 A「黄金时刻 / 太阳方位」的计算与格式化（V4.18.0）
 * @description
 *  用 suncalc（BSD-2-Clause）算某日某地的日出日落 / 黄金时刻 / 蓝调时刻 / 晨昏蒙影，
 *  并提供时区相关的纯函数（UTC 偏移、按 IANA 时区格式化、时间轴分段）。
 *  本文件只在 GoldenHourTool 内动态 import，不进 /tools 首页 chunk。
 */

import * as SunCalc from 'suncalc';
import {
  formatClock,
  getUtcOffsetMinutes,
  minutesOfDayInZone,
  todayInZone,
} from './tzConvert';

export { formatClock, getUtcOffsetMinutes, minutesOfDayInZone, todayInZone };

// 自定义时刻：太阳高度角 -4°（蓝调结束 → 黄金开始 / 黄金结束 → 蓝调开始）。
// suncalc 内置给了 -6°（民用晨昏蒙影 dawn/dusk）与 +6°（goldenHourEnd/goldenHour），
// 但蓝调时刻的定义是 -6° ~ -4°，需要补这两个边界。
SunCalc.addTime(-4, 'blueMorningEnd', 'blueEveningStart');

/** 一段时间范围（可能是 null —— 极昼/极夜等情况下该时刻不存在） */
export interface SunRange {
  start: Date | null;
  end: Date | null;
}

/** 一天的太阳时刻结果 */
export interface SunDayResult {
  sunrise: Date | null;
  sunset: Date | null;
  /** 黄金时刻（早）：-4° → +6° */
  goldenMorning: SunRange;
  /** 黄金时刻（晚）：+6° → -4° */
  goldenEvening: SunRange;
  /** 蓝调时刻（早）：-6° → -4° */
  blueMorning: SunRange;
  /** 蓝调时刻（晚）：-4° → -6° */
  blueEvening: SunRange;
  /** 民用晨昏蒙影（早）：-6° → 日出 / （晚）：日落 → -6° */
  civilMorning: SunRange;
  civilEvening: SunRange;
  /** 航海晨昏蒙影（早）：-12° → -6° / （晚）：-6° → -12° */
  nauticalMorning: SunRange;
  nauticalEvening: SunRange;
  solarNoon: Date | null;
  /** 正午太阳高度角（度） */
  noonAltitude: number | null;
  /** 极昼：太阳整日不落 */
  alwaysUp: boolean;
  /** 极夜：太阳整日不升 */
  alwaysDown: boolean;
}

function dateOrNull(v: unknown): Date | null {
  return v instanceof Date && !Number.isNaN(v.getTime()) ? v : null;
}

function range(start: unknown, end: unknown): SunRange {
  return { start: dateOrNull(start), end: dateOrNull(end) };
}

/**
 * 计算某日某地的太阳时刻。
 * @param dateStr `YYYY-MM-DD`（按 utcOffsetMinutes 所在时区的民用日）
 * @param lat 纬度
 * @param lon 经度
 * @param utcOffsetMinutes 该日该时区的 UTC 偏移（分钟，东为正）
 * @returns 计算结果；dateStr 非法返回 null
 */
export function computeSunDay(
  dateStr: string,
  lat: number,
  lon: number,
  utcOffsetMinutes: number,
): SunDayResult | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  // 取该日 UTC 正午作为锚点，配合 utcOffset 让 suncalc 锁定「该时区的民用日」
  const anchor = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  const t = SunCalc.getTimes(anchor, lat, lon, 0, utcOffsetMinutes);

  const sunrise = dateOrNull(t.sunrise);
  const sunset = dateOrNull(t.sunset);
  const solarNoon = dateOrNull(t.solarNoon);

  let noonAltitude: number | null = null;
  if (solarNoon) {
    noonAltitude = SunCalc.getPosition(solarNoon, lat, lon).altitude;
  }

  return {
    sunrise,
    sunset,
    goldenMorning: range(t.blueMorningEnd, t.goldenHourEnd),
    goldenEvening: range(t.goldenHour, t.blueEveningStart),
    blueMorning: range(t.dawn, t.blueMorningEnd),
    blueEvening: range(t.blueEveningStart, t.dusk),
    civilMorning: range(t.dawn, t.sunrise),
    civilEvening: range(t.sunset, t.dusk),
    nauticalMorning: range(t.nauticalDawn, t.dawn),
    nauticalEvening: range(t.dusk, t.nauticalDusk),
    solarNoon,
    noonAltitude,
    alwaysUp: t.alwaysUp === true,
    alwaysDown: t.alwaysDown === true,
  };
}

/** 此刻太阳位置（高度角、方位角；方位角以正北为 0°、顺时针） */
export function getSunPositionNow(lat: number, lon: number, date: Date = new Date()): { altitude: number; azimuth: number } {
  const p = SunCalc.getPosition(date, lat, lon);
  return { altitude: p.altitude, azimuth: p.azimuth };
}

/** 时间轴色带的一个分段 */
export type BandTone = 'night' | 'nautical' | 'blue' | 'golden' | 'day';

export interface TimelineBand {
  /** 起始分钟（0..1440，含） */
  from: number;
  /** 结束分钟（0..1440，不含） */
  to: number;
  tone: BandTone;
}

/**
 * 把一天的太阳时刻切成连续色带（0..1440 分钟），供时间轴渲染。
 * 极昼/极夜由 suncalc 的 alwaysUp/alwaysDown 标记，返回单色带。
 */
export function buildTimelineBands(sun: SunDayResult, timeZone: string): TimelineBand[] {
  if (sun.alwaysUp) return [{ from: 0, to: 1440, tone: 'day' }];
  if (sun.alwaysDown) return [{ from: 0, to: 1440, tone: 'night' }];

  const at = (d: Date | null): number | null => (d ? minutesOfDayInZone(d, timeZone) : null);

  const cuts: Array<{ at: number; tone: BandTone }> = [];
  const push = (d: Date | null, tone: BandTone) => {
    const m = at(d);
    if (m !== null) cuts.push({ at: m, tone });
  };
  // 早晨：夜 → 航海 → 蓝调 → 黄金 → 白天
  push(sun.nauticalMorning.start, 'nautical');
  push(sun.civilMorning.start, 'blue');
  push(sun.blueMorning.end, 'golden');
  push(sun.goldenMorning.end, 'day');
  // 傍晚：白天 → 黄金 → 蓝调 → 航海 → 夜
  push(sun.goldenEvening.start, 'golden');
  push(sun.blueEvening.start, 'blue');
  push(sun.civilEvening.end, 'nautical');
  push(sun.nauticalEvening.end, 'night');

  cuts.sort((a, b) => a.at - b.at);

  if (cuts.length === 0) return [{ from: 0, to: 1440, tone: 'night' }];

  const bands: TimelineBand[] = [];
  let cursor = 0;
  let tone: BandTone = 'night';
  for (const c of cuts) {
    const atMin = Math.max(0, Math.min(1440, c.at));
    if (atMin > cursor) bands.push({ from: cursor, to: atMin, tone });
    cursor = atMin;
    tone = c.tone;
  }
  if (cursor < 1440) bands.push({ from: cursor, to: 1440, tone });
  return bands;
}
