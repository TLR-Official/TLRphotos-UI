/**
 * @file TimeConverterTool.tsx — 小工具 G「UTC ↔ 本地时间换算」（V4.18.0）
 * @description
 *  两种方向：UTC → 指定 IANA 时区 / 指定时区墙钟 → UTC。
 *  纯前端，用 Intl.DateTimeFormat 与 IANA 时区（无额外依赖、无网络请求）。
 */

import { useMemo, useState } from 'react';
import {
  availableTimeZones,
  browserTimeZone,
  formatDateTimeInZone,
  formatDateTimeUtc,
  getUtcOffsetMinutes,
  getZoneParts,
  parseDateAndTime,
  zonedWallTimeToUtc,
} from './tzConvert';

type Mode = 'utc2zone' | 'zone2utc';

function offsetLabel(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function nowUtcParts(): { date: string; time: string } {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

export function TimeConverterTool() {
  const zones = useMemo(availableTimeZones, []);
  const [mode, setMode] = useState<Mode>('utc2zone');
  const [tz, setTz] = useState(browserTimeZone);
  const initial = nowUtcParts();
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);

  const parsed = parseDateAndTime(date, time);

  const result = useMemo(() => {
    if (!parsed) return { ok: false as const, message: '请输入有效的日期（YYYY-MM-DD）与时间（HH:mm）。' };
    if (mode === 'utc2zone') {
      const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, parsed.hour, parsed.minute));
      if (Number.isNaN(utc.getTime())) {
        return { ok: false as const, message: '无法解析这个 UTC 时间。' };
      }
      return {
        ok: true as const,
        text: formatDateTimeInZone(utc, tz),
        detail: `${tz} · ${offsetLabel(getUtcOffsetMinutes(utc, tz))}`,
      };
    }
    const utc = zonedWallTimeToUtc(parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute, tz);
    if (!utc) {
      return {
        ok: false as const,
        message: '这个墙钟时间在该时区不存在（夏令时跳变），或日期不合法。',
      };
    }
    return {
      ok: true as const,
      text: formatDateTimeUtc(utc),
      detail: `UTC · ${offsetLabel(getUtcOffsetMinutes(utc, tz))}（${tz}）`,
    };
  }, [parsed, mode, tz]);

  const fillNow = () => {
    if (mode === 'utc2zone') {
      const p = nowUtcParts();
      setDate(p.date);
      setTime(p.time);
    } else {
      const p = getZoneParts(new Date(), tz);
      const pad = (n: number) => String(n).padStart(2, '0');
      setDate(`${p.year}-${pad(p.month)}-${pad(p.day)}`);
      setTime(`${pad(p.hour)}:${pad(p.minute)}`);
    }
  };

  const inputCls =
    'mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700';

  const tabCls = (active: boolean) =>
    `flex-1 min-h-[44px] rounded-lg px-4 text-sm font-medium transition-colors ${
      active ? 'bg-blue-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
    }`;

  return (
    <div>
      <div className="flex gap-2 mb-4">
        <button type="button" className={tabCls(mode === 'utc2zone')} onClick={() => setMode('utc2zone')}>
          UTC → 时区时间
        </button>
        <button type="button" className={tabCls(mode === 'zone2utc')} onClick={() => setMode('zone2utc')}>
          时区时间 → UTC
        </button>
      </div>

      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">
              {mode === 'utc2zone' ? 'UTC 日期' : '当地日期'}
            </span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">
              {mode === 'utc2zone' ? 'UTC 时间' : '当地时间'}
            </span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
          </label>
        </div>

        <div className="mt-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">
              {mode === 'utc2zone' ? '目标时区' : '源时区'}
            </span>
            <select value={tz} onChange={(e) => setTz(e.target.value)} className={inputCls}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
        </div>

        <button
          type="button"
          onClick={fillNow}
          className="mt-4 px-4 py-2 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-sm hover:bg-blue-100 transition-colors min-h-[44px]"
        >
          填入现在
        </button>
      </div>

      {result.ok ? (
        <div className="rounded-xl bg-blue-50 border border-blue-100 p-4">
          <div className="text-xs text-blue-700 font-medium mb-1">
            {mode === 'utc2zone' ? `${tz} 时间` : 'UTC 时间'}
          </div>
          <div className="text-2xl font-semibold text-gray-900 tabular-nums">{result.text}</div>
          <div className="text-xs text-gray-500 mt-1">{result.detail}</div>
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {result.message}
        </div>
      )}
    </div>
  );
}
