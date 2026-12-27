/**
 * @file CodeLookupTool.tsx — 小工具 E「代码速查」（V4.19.0 U3）
 * @description
 *  输入机场 / 航司 / 机型代码或名称 → 本地检索：
 *    机场 1340（OurAirports，PD）· 航司 939（OpenTravelData optd_airlines，CC BY 4.0）· 机型 31（常见机型小表）
 *  重码 IATA 保留多候选；空结果提示「未收录」；纯前端、不发请求。
 */

import { useMemo, useState } from 'react';
import { searchCodes } from './codeLookup';
import type { CodeKind, CodeKindFilter } from './codeLookup';

const KIND_LABEL: Record<CodeKind, string> = {
  airport: '机场',
  airline: '航司',
  aircraft: '机型',
};

const KIND_CLASS: Record<CodeKind, string> = {
  airport: 'bg-blue-50 text-blue-700',
  airline: 'bg-emerald-50 text-emerald-700',
  aircraft: 'bg-amber-50 text-amber-700',
};

const FILTERS: { key: CodeKindFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'airport', label: '机场' },
  { key: 'airline', label: '航司' },
  { key: 'aircraft', label: '机型' },
];

export function CodeLookupTool() {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CodeKindFilter>('all');

  const hits = useMemo(() => searchCodes(query, kind), [query, kind]);
  const trimmed = query.trim();

  return (
    <div>
      <div className="rounded-xl border border-gray-200 p-4 md:p-5 mb-6">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">代码或名称</span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入代码或名称，如 PEK、CA、B738、Air China"
            autoComplete="off"
            className="mt-1 w-full h-11 rounded-lg border border-gray-300 px-3 text-gray-900 bg-white focus:outline-none focus:ring-1 focus:ring-blue-700 focus:border-blue-700"
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setKind(f.key)}
              className={`min-h-[36px] px-3 rounded-full border text-xs ${
                kind === f.key
                  ? 'border-blue-700 bg-blue-700 text-white'
                  : 'border-gray-200 text-gray-600 hover:border-blue-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {!trimmed && (
        <p className="text-sm text-gray-500">
          支持：机场 IATA / ICAO 码或名称（如 PEK、ZBAA、浦东）、航司 IATA / ICAO 码或名称（如 CA、CCA、Air China）、机型 ICAO 代码（如 B738）。
        </p>
      )}

      {trimmed && hits.length === 0 && (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
          未收录「{trimmed}」。可换个写法或换一类（机场 / 航司 / 机型）再试。
        </div>
      )}

      {trimmed && hits.length > 0 && (
        <>
          <div className="text-xs text-gray-400 mb-2">找到 {hits.length} 条{kind === 'all' ? '（机场 / 航司 / 机型）' : ''}</div>
          <ul className="space-y-2">
            {hits.map((h, i) => (
              <li key={`${h.kind}-${h.code}-${h.title}-${i}`} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-xs ${KIND_CLASS[h.kind]}`}>{KIND_LABEL[h.kind]}</span>
                      <span className="font-semibold text-gray-900 break-all">{h.title}</span>
                    </div>
                    <div className="mt-1 text-sm text-gray-500">{h.sub}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-semibold text-blue-700 tabular-nums">{h.code}</div>
                    {h.code2 && h.code2 !== h.code && <div className="text-xs text-gray-400 tabular-nums">{h.code2}</div>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="mt-6 text-xs text-gray-400 leading-relaxed">
        机场数据来自 OurAirports（Public Domain）· 航司代码来自 OpenTravelData（CC BY 4.0，{`2026-12-27`} 快照，仅活跃航司）· 机型展示名为常见机型小表（31 条，非官方全集）。
        重码的航司 IATA 码会保留全部候选。
      </p>
    </div>
  );
}
