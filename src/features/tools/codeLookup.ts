/**
 * @file codeLookup.ts — E 代码速查的纯检索函数（V4.19.0 U3）
 * @description
 *  数据：机场 airportData 1340 条（OurAirports，PD）；航司 OPTD 活跃 939 行（CC BY 4.0）；
 *        机型展示名 31 条（与后端 ICAO_TYPE_NAMES 同源）。
 *  检索：大小写不敏感、trim；按「代码精确 > 代码前缀 > 名称包含」排序；
 *        重码 IATA（22 个）返回全部候选；空串返回空。
 */

import { AIRPORTS } from '../../shared/airportData';
import { AIRLINE_CODES } from './data/airlineCodes';
import { AIRCRAFT_TYPE_NAMES } from './data/aircraftTypes';

/** 结果种类 */
export type CodeKind = 'airport' | 'airline' | 'aircraft';
/** 检索范围 */
export type CodeKindFilter = CodeKind | 'all';

/** 一条检索结果 */
export interface CodeLookupHit {
  kind: CodeKind;
  /** 主代码（机场：IATA 优先否则 ICAO；航司：IATA 优先否则 ICAO；机型：ICAO 码） */
  code: string;
  /** 次要代码（机场 ICAO；航司 ICAO；机型无） */
  code2: string;
  /** 主标题（机场名 / 航司名 / 机型展示名） */
  title: string;
  /** 副标题（机场：城市 · 国家；航司：IATA/ICAO；机型：ICAO 码） */
  sub: string;
}

/** 单次检索最多返回条数 */
export const MAX_HITS = 30;

interface Scored {
  score: number;
  hit: CodeLookupHit;
}

function scoreCode(q: string, code: string, code2: string): number | null {
  if (!code && !code2) return null;
  if (code === q || code2 === q) return 0;
  if (code.startsWith(q) || code2.startsWith(q)) return 1;
  return null;
}

/** 检索代码或名称；kind 过滤种类 */
export function searchCodes(query: string, kind: CodeKindFilter = 'all'): CodeLookupHit[] {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const scored: Scored[] = [];

  if (kind === 'all' || kind === 'airport') {
    for (const [iata, icao, name, city, country] of AIRPORTS) {
      const s = scoreCode(q, iata, icao);
      if (s !== null) {
        scored.push({
          score: s,
          hit: { kind: 'airport', code: iata || icao, code2: icao, title: name, sub: [city, country].filter(Boolean).join(' · ') },
        });
        continue;
      }
      if (name.toUpperCase().includes(q) || (city && city.toUpperCase().includes(q))) {
        scored.push({
          score: 2,
          hit: { kind: 'airport', code: iata || icao, code2: icao, title: name, sub: [city, country].filter(Boolean).join(' · ') },
        });
      }
    }
  }

  if (kind === 'all' || kind === 'airline') {
    for (const [iata, icao, name] of AIRLINE_CODES) {
      const s = scoreCode(q, iata, icao);
      if (s !== null) {
        scored.push({
          score: s,
          hit: {
            kind: 'airline',
            code: iata || icao,
            code2: icao,
            title: name,
            sub: `IATA ${iata || '—'} · ICAO ${icao || '—'}`,
          },
        });
        continue;
      }
      if (name.toUpperCase().includes(q)) {
        scored.push({
          score: 2,
          hit: {
            kind: 'airline',
            code: iata || icao,
            code2: icao,
            title: name,
            sub: `IATA ${iata || '—'} · ICAO ${icao || '—'}`,
          },
        });
      }
    }
  }

  if (kind === 'all' || kind === 'aircraft') {
    for (const [code, name] of AIRCRAFT_TYPE_NAMES) {
      const s = scoreCode(q, code, '');
      if (s !== null) {
        scored.push({ score: s, hit: { kind: 'aircraft', code, code2: '', title: name, sub: `ICAO 机型码 ${code}` } });
        continue;
      }
      if (name.toUpperCase().includes(q)) {
        scored.push({ score: 2, hit: { kind: 'aircraft', code, code2: '', title: name, sub: `ICAO 机型码 ${code}` } });
      }
    }
  }

  // 稳定排序：先按分数，再保持原顺序（机场→航司→机型、数据文件顺序）
  return scored
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .slice(0, MAX_HITS)
    .map((x) => x.hit);
}
