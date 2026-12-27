/**
 * @file GoldenHourTool.tsx — 小工具 A「黄金时刻 / 太阳方位」（V4.18.0）
 * @description
 *  选机场（1340 条离线数据）或手填经纬度 + 日期 + 时区 → 日出日落、黄金时刻、
 *  蓝调时刻、民用/航海晨昏蒙影、正午高度角 + 24h 光线时间轴 + 当天「此刻」卡片。
 *  suncalc 与 solar.ts 只在打开本工具时动态 import。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AirportTuple } from '../../shared/airportData';

interface AirportOption {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  /** IANA 时区名（V4.19.0 D1：选机场时自动切时区） */
  tz: string;
}

interface Row {
  label: string;
  value: string;
}

interface BandView {
  left: number;
  width: number;
  tone: string;
}

interface GoldenHourView {
  rows: Row[];
  bands: BandView[];
  now: { alt: string; az: string; phase: string } | null;
  extreme: string | null;
}

const TONE_CLASS: Record<string, string> = {
  night: 'bg-slate-800',
  nautical: 'bg-slate-600',
  blue: 'bg-blue-300',
  golden: 'bg-amber-300',
  day: 'bg-yellow-100',
};

const FALLBACK_ZONES = [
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

function localToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function browserZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // ignore
  }
  return 'Asia/Shanghai';
}

function zoneList(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    const list = intl.supportedValuesOf?.('timeZone');
    if (list && list.length > 0) return list;
  } catch {
    // ignore
  }
  return FALLBACK_ZONES;
}

export function GoldenHourTool() {
  const [airports, setAirports] = useState<AirportOption[] | null>(null);
  const [airportsError, setAirportsError] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<AirportOption | null>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(localToday);
  const [tz, setTz] = useState(browserZone);
  // V4.19.0 D1：选机场时自动切到该机场时区；用户手改过时区后（tzManual=true）不再被自动覆盖
  const [tzManual, setTzManual] = useState(false);
  const [manual, setManual] = useState(false);
  const [manualLat, setManualLat] = useState('');
  const [manualLon, setManualLon] = useState('');
  const [view, setView] = useState<GoldenHourView | null>(null);
  const [calcError, setCalcError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const tzOptions = useMemo(zoneList, []);

  // 加载 1340 条机场数据（动态 import，与 airportLookup 共用同一 chunk）
  useEffect(() => {
    let alive = true;
    import('../../shared/airportData')
      .then((m) => {
        if (!alive) return;
        const list: AirportOption[] = m.AIRPORTS.map((t: AirportTuple) => ({
          iata: t[0],
          icao: t[1],
          name: t[2],
          city: t[3],
          country: t[4],
          lat: t[5],
          lon: t[6],
          tz: t[7],
        }));
        setAirports(list);
        const pek = list.find((a) => a.iata === 'PEK') ?? list[0];
        if (pek) {
          setSelected(pek);
          setQuery(`${pek.iata || pek.icao} · ${pek.name}`);
          setManualLat(String(pek.lat));
          setManualLon(String(pek.lon));
        }
      })
      .catch(() => {
        if (alive) setAirportsError('机场数据加载失败，可改用手动输入经纬度。');
      });
    return () => {
      alive = false;
    };
  }, []);

  // 点击外部关闭搜索结果
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const matches = useMemo(() => {
    if (!airports) return [];
    const q = query.trim().toUpperCase();
    if (!q) return airports.slice(0, 12);
    return airports
      .filter(
        (a) =>
          a.iata.includes(q) ||
          a.icao.includes(q) ||
          a.name.toUpperCase().includes(q) ||
          a.city.toUpperCase().includes(q),
      )
      .slice(0, 12);
  }, [airports, query]);

  // 计算太阳时刻
  useEffect(() => {
    let alive = true;
    const lat = manual ? Number(manualLat) : selected?.lat;
    const lon = manual ? Number(manualLon) : selected?.lon;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setView(null);
      return;
    }
    if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setView(null);
      setCalcError(manual ? '请输入有效的经纬度数字。' : '');
      return;
    }
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setView(null);
      setCalcError('经纬度超出范围（纬度 -90~90，经度 -180~180）。');
      return;
    }
    setCalcError('');

    (async () => {
      try {
        const solar = await import('./solar');
        if (!alive) return;

        const [y, m, d] = date.split('-').map(Number);
        const anchor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
        const offset = solar.getUtcOffsetMinutes(anchor, tz);
        const sun = solar.computeSunDay(date, lat, lon, offset);
        if (!alive) return;
        if (!sun) {
          setView(null);
          return;
        }

        const clock = (x: Date | null) => solar.formatClock(x, tz);
        const range = (r: { start: Date | null; end: Date | null }) =>
          r.start && r.end ? `${clock(r.start)} – ${clock(r.end)}` : '—';

        const extreme = sun.alwaysUp
          ? '极昼：当日太阳不落，没有日出/日落。'
          : sun.alwaysDown
            ? '极夜：当日太阳不升，没有日出/日落。'
            : null;

        const rows: Row[] = [
          { label: '日出', value: extreme ? '—' : clock(sun.sunrise) },
          { label: '日落', value: extreme ? '—' : clock(sun.sunset) },
          { label: '黄金时刻（早）', value: range(sun.goldenMorning) },
          { label: '黄金时刻（晚）', value: range(sun.goldenEvening) },
          { label: '蓝调时刻（早）', value: range(sun.blueMorning) },
          { label: '蓝调时刻（晚）', value: range(sun.blueEvening) },
          {
            label: '民用晨昏蒙影',
            value: `${range(sun.civilMorning)} / ${range(sun.civilEvening)}`,
          },
          {
            label: '航海晨昏蒙影',
            value: `${range(sun.nauticalMorning)} / ${range(sun.nauticalEvening)}`,
          },
          {
            label: '正午高度角',
            value:
              sun.noonAltitude === null
                ? '—'
                : `${sun.noonAltitude.toFixed(1)}°（${clock(sun.solarNoon)}）`,
          },
        ];

        const bands: BandView[] = solar.buildTimelineBands(sun, tz).map((b) => ({
          left: (b.from / 1440) * 100,
          width: ((b.to - b.from) / 1440) * 100,
          tone: b.tone,
        }));

        let now: GoldenHourView['now'] = null;
        if (solar.todayInZone(tz) === date) {
          const p = solar.getSunPositionNow(lat, lon);
          const phase =
            p.altitude < -6
              ? '天还黑着'
              : p.altitude < 0
                ? '晨昏蒙影中'
                : p.altitude < 6
                  ? '黄金时刻附近'
                  : '白天';
          now = {
            alt: `${p.altitude.toFixed(1)}°`,
            az: `${Math.round(p.azimuth)}°`,
            phase,
          };
        }

        setView({ rows, bands, now, extreme });
      } catch {
        if (alive) {
          setView(null);
          setCalcError('太阳位置计算失败，请稍后再试。');
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [selected, manual, manualLat, manualLon, date, tz]);

  const pick = (a: AirportOption) => {
    setSelected(a);
    setQuery(`${a.iata || a.icao} · ${a.name}`);
    setOpen(false);
    setManual(false);
    setManualLat(String(a.lat));
    setManualLon(String(a.lon));
    // V4.19.0 D1：选机场自动切时区；用户手改过时区后保留手改
    if (!tzManual) setTz(a.tz);
  };

  /** 恢复自动时区（跟随机场） */
  const resetAutoTz = () => {
    setTzManual(false);
    setTz(selected?.tz ?? browserZone());
  };

  const inputCls =
    'mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700';

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div ref={listRef} className="relative">
            <label className="block">
              <span className="text-sm font-medium text-gray-700">机场</span>
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  const v = e.target.value;
                  setQuery(v);
                  setOpen(true);
                  if (selected && v !== `${selected.iata || selected.icao} · ${selected.name}`) {
                    setSelected(null);
                  }
                }}
                onFocus={() => setOpen(true)}
                placeholder="输入三字码 / 四字码 / 机场名，如 PEK、浦东"
                autoComplete="off"
                className={inputCls}
              />
            </label>
            {open && matches.length > 0 && (
              <ul className="absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
                {matches.map((a) => (
                  <li key={`${a.icao}-${a.iata}`}>
                    <button
                      type="button"
                      onClick={() => pick(a)}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 min-h-[44px]"
                    >
                      <span className="font-medium text-blue-700">{a.iata || a.icao}</span>
                      <span className="text-gray-400"> · </span>
                      <span className="text-gray-900">{a.name}</span>
                      {a.city && <span className="text-gray-400">（{a.city}）</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {open && query.trim() && matches.length === 0 && (
              <p className="absolute z-20 mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-500 shadow-lg">
                没找到匹配的机场，可勾选下方「手动输入经纬度」。
              </p>
            )}
          </div>
          <label className="block">
            <span className="text-sm font-medium text-gray-700">日期</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>

        <div className="mt-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">时区（结果按此时区显示）</span>
            <select
              value={tz}
              onChange={(e) => {
                setTz(e.target.value);
                setTzManual(true);
              }}
              className={inputCls}
            >
              {tzOptions.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
            {tzManual ? (
              <p className="mt-1 text-xs text-gray-500">
                已手动指定时区（选机场不再自动切换）。
                <button type="button" onClick={resetAutoTz} className="ml-1 text-blue-700 hover:underline">
                  恢复自动（跟随机场）
                </button>
              </p>
            ) : (
              <p className="mt-1 text-xs text-gray-400">选机场时会自动切到该机场所在地时区；手动改过之后保留你的选择。</p>
            )}
          </label>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-100">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 min-h-[44px]">
            <input
              type="checkbox"
              checked={manual}
              onChange={(e) => {
                setManual(e.target.checked);
                if (e.target.checked && !manualLat && selected) {
                  setManualLat(String(selected.lat));
                  setManualLon(String(selected.lon));
                }
              }}
              className="w-4 h-4 accent-blue-700"
            />
            手动输入经纬度（机场没有坐标时用）
          </label>
          {manual && (
            <div className="grid grid-cols-2 gap-3 mt-2">
              <label className="block">
                <span className="text-xs text-gray-500">纬度</span>
                <input
                  type="number"
                  step="0.0001"
                  value={manualLat}
                  onChange={(e) => setManualLat(e.target.value)}
                  className={inputCls}
                />
              </label>
              <label className="block">
                <span className="text-xs text-gray-500">经度</span>
                <input
                  type="number"
                  step="0.0001"
                  value={manualLon}
                  onChange={(e) => setManualLon(e.target.value)}
                  className={inputCls}
                />
              </label>
            </div>
          )}
          {airportsError && <p className="mt-2 text-sm text-amber-700">{airportsError}</p>}
        </div>
      </div>

      {calcError && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 mb-6">
          {calcError}
        </div>
      )}

      {!selected && !manual && !calcError && (
        <p className="text-sm text-gray-500 mb-6">请先在上方搜索并选择一个机场（或勾选手动输入经纬度）。</p>
      )}

      {view && (
        <>
          {view.extreme && (
            <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800 mb-4">
              {view.extreme}
            </div>
          )}

          {view.now && (
            <div className="rounded-xl bg-blue-50 border border-blue-100 p-4 mb-6">
              <div className="text-xs text-blue-700 font-medium mb-1">此刻</div>
              <div className="text-lg font-semibold text-gray-900">
                太阳高度角 {view.now.alt} · 方位 {view.now.az}
              </div>
              <div className="text-xs text-gray-500 mt-1">{view.now.phase}</div>
            </div>
          )}

          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <tbody>
                {view.rows.map((r, i) => (
                  <tr key={r.label} className={i % 2 ? 'bg-gray-50/60' : 'bg-white'}>
                    <td className="px-4 py-2.5 text-gray-500 w-40">{r.label}</td>
                    <td className="px-4 py-2.5 text-gray-900 font-medium tabular-nums">{r.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-6">
            <div className="text-sm font-medium text-gray-700 mb-2">一天的光线</div>
            <div className="relative h-10 rounded-lg overflow-hidden border border-gray-200 bg-slate-800">
              {view.bands.map((b, i) => (
                <div
                  key={i}
                  className={`absolute inset-y-0 ${TONE_CLASS[b.tone] ?? 'bg-slate-800'}`}
                  style={{ left: `${b.left}%`, width: `${b.width}%` }}
                />
              ))}
            </div>
            <div className="flex justify-between text-[11px] text-gray-400 mt-1 tabular-nums">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
