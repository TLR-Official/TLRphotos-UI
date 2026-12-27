/**
 * @file tzConvert.ts — 时区换算纯函数（V4.18.0）
 * @description
 *  小工具 G「UTC ↔ 本地时间换算」与 A「黄金时刻」共用。
 *  只用 Intl.DateTimeFormat（IANA 时区），不引入任何时区库。
 */

/** 某时刻在指定时区的墙钟分量 */
export interface ZoneParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 取某时刻在指定 IANA 时区的墙钟分量 */
export function getZoneParts(date: Date, timeZone: string): ZoneParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** 给定时刻在指定时区的 UTC 偏移（分钟，东为正） */
export function getUtcOffsetMinutes(date: Date, timeZone: string): number {
  const p = getZoneParts(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUTC - date.getTime()) / 60000);
}

/** 按 IANA 时区格式化为 HH:mm（无效/空返回 '—'） */
export function formatClock(date: Date | null | undefined, timeZone: string): string {
  if (!date || Number.isNaN(date.getTime())) return '—';
  const p = getZoneParts(date, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** 某时刻在指定时区是当天的第几分钟（0..1439） */
export function minutesOfDayInZone(date: Date, timeZone: string): number {
  const p = getZoneParts(date, timeZone);
  return (p.hour % 24) * 60 + p.minute;
}

/** 指定时区的今天（YYYY-MM-DD） */
export function todayInZone(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** 按 IANA 时区格式化为 YYYY-MM-DD HH:mm */
export function formatDateTimeInZone(date: Date, timeZone: string): string {
  const p = getZoneParts(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** 按 UTC 格式化为 YYYY-MM-DD HH:mm */
export function formatDateTimeUtc(date: Date): string {
  return formatDateTimeInZone(date, 'UTC');
}

/**
 * 把「某时区的墙钟时间」换算成 UTC 时刻。
 * @returns UTC Date；若该墙钟时间在夏令时跳变中不存在（如春季某天 02:30），返回 null
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date | null {
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hour) ||
    !Number.isFinite(minute) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  if (!Number.isFinite(guess)) return null;

  const off1 = getUtcOffsetMinutes(new Date(guess), timeZone);
  let utc = guess - off1 * 60000;
  const off2 = getUtcOffsetMinutes(new Date(utc), timeZone);
  if (off2 !== off1) utc = guess - off2 * 60000;

  const d = new Date(utc);
  if (Number.isNaN(d.getTime())) return null;

  // 往返校验：换算回该时区的墙钟必须与输入一致（DST 空洞会不一致）
  const p = getZoneParts(d, timeZone);
  if (p.year !== year || p.month !== month || p.day !== day || p.hour !== hour || p.minute !== minute) {
    return null;
  }
  return d;
}

/** 解析 `YYYY-MM-DD` 与 `HH:mm` 为数字分量；非法返回 null */
export function parseDateAndTime(dateStr: string, timeStr: string): { year: number; month: number; day: number; hour: number; minute: number } | null {
  const md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const mt = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!md || !mt) return null;
  const year = Number(md[1]);
  const month = Number(md[2]);
  const day = Number(md[3]);
  const hour = Number(mt[1]);
  const minute = Number(mt[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  // 检查日历合法性（如 2 月 30 日）
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return { year, month, day, hour, minute };
}

/** 按 IANA 时区列出可选时区（老浏览器无 supportedValuesOf 时回退常见列表） */
export function availableTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    const list = intl.supportedValuesOf?.('timeZone');
    if (list && list.length > 0) return list;
  } catch {
    // 走回退
  }
  return [
    'UTC',
    'Asia/Shanghai',
    'Asia/Hong_Kong',
    'Asia/Tokyo',
    'Asia/Singapore',
    'Asia/Dubai',
    'Europe/London',
    'Europe/Paris',
    'America/New_York',
    'America/Los_Angeles',
    'Australia/Sydney',
  ];
}

/** 浏览器当前时区（无法取得时回退 Asia/Shanghai） */
export function browserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // ignore
  }
  return 'Asia/Shanghai';
}
