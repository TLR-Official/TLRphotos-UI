#!/usr/bin/env node
/**
 * build-tools-data.mjs — 构建期数据生成脚本（V4.19.0，一次性，不入 runtime）
 *
 * 生成三份前端静态数据：
 *   D1  src/shared/airportData.ts        ← OurAirports 1240 条 + OPTD optd_por_public 时区（第 8 列）
 *   D2  src/shared/registrationPrefixData.ts ← marcaicart/aircraft-registration-format（MIT）
 *   D3  src/features/tools/data/airlineCodes.ts ← OpenTravelData optd_airlines（CC BY 4.0）活跃航司
 *
 * 输入（不提交进仓库，放在临时目录）：
 *   <DATA_DIR>/optd_por_public.csv
 *   <DATA_DIR>/optd_airlines.csv
 *   <DATA_DIR>/package/dist/index.js     （npm pack aircraft-registration-format@0.1.4 解包）
 * 用法：
 *   node scripts/data/build-tools-data.mjs            （默认 DATA_DIR = <repo>/.tmp-v419）
 *   TOOLS_DATA_SRC=/path/to/data node scripts/data/build-tools-data.mjs
 *
 * 数据快照日期：2026-12-27。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA_DIR = process.env.TOOLS_DATA_SRC || path.join(ROOT, '.tmp-v419');
const SNAPSHOT = '2026-12-27';

// ─────────────────────────────────────────────────────────────
// D1 机场 → IANA 时区
// ─────────────────────────────────────────────────────────────
function buildAirportTimezones() {
  const file = path.join(ROOT, 'src/shared/airportData.ts');
  const src = fs.readFileSync(file, 'utf8');
  const marker = 'export const AIRPORTS: readonly AirportTuple[] = [';
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('airportData.ts: AIRPORTS marker not found');
  const b = src.indexOf('\n];', a);
  const body = src.slice(a + marker.length, b);
  const rows = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('['))
    .map((l) => JSON.parse(l.replace(/,\s*$/, '')));
  if (rows.length !== 1340) throw new Error('airport rows != 1340: ' + rows.length);
  if (rows[0].length !== 7) throw new Error('airport tuple not 7 columns; already migrated?');

  const por = fs.readFileSync(path.join(DATA_DIR, 'optd_por_public.csv'), 'utf8').split(/\r?\n/);
  const hdr = por[0].split('^');
  const ix = Object.fromEntries(hdr.map((c, i) => [c, i]));
  for (const k of ['iata_code', 'icao_code', 'timezone', 'country_code']) {
    if (ix[k] === undefined) throw new Error('optd_por_public.csv missing column ' + k);
  }
  const byIcao = new Map();
  const byIata = new Map();
  const push = (m, k, v) => {
    if (!k) return;
    const arr = m.get(k);
    if (arr) arr.push(v);
    else m.set(k, [v]);
  };
  for (let k = 1; k < por.length; k++) {
    const line = por[k];
    if (!line) continue;
    const p = line.split('^');
    if (p.length <= ix.timezone) continue;
    const tz = p[ix.timezone].trim();
    if (!tz) continue;
    const cc = p[ix.country_code].trim().toUpperCase();
    push(byIcao, p[ix.icao_code].trim().toUpperCase(), { tz, cc });
    push(byIata, p[ix.iata_code].trim().toUpperCase(), { tz, cc });
  }

  // EH（西撒哈拉）常用 MA 的时区登记做特判；其余国家必须一致才采信，避免 IATA 撞码
  const normCc = (c) => (c === 'EH' ? 'MA' : c);
  const DEFAULTS = { CN: 'Asia/Shanghai', HK: 'Asia/Hong_Kong', TW: 'Asia/Taipei' };

  const counts = { icao: 0, iata: 0, default: 0 };
  const out = rows.map((r) => {
    const [, icao, , , cc, , ] = r;
    const ncc = normCc(cc);
    let tz = null;
    let how = 'default';
    for (const c of byIcao.get(icao.toUpperCase()) || []) {
      if (c.cc === ncc) { tz = c.tz; how = 'icao'; break; }
    }
    if (!tz) {
      const iata = String(r[0] || '').toUpperCase();
      for (const c of iata ? byIata.get(iata) || [] : []) {
        if (c.cc === ncc) { tz = c.tz; how = 'iata'; break; }
      }
    }
    if (!tz) {
      tz = DEFAULTS[cc] || null;
      how = 'default';
    }
    if (!tz) throw new Error(`no timezone for ${icao} ${cc}`);
    // 产品口径：中国（含大陆全部机场）统一 Asia/Shanghai（OPTD 的 Asia/Urumqi、Asia/Chongqing 不采用）
    if (cc === 'CN') tz = 'Asia/Shanghai';
    counts[how] += 1;
    return [...r, tz];
  });

  const literal = out.map((r) => '  ' + JSON.stringify(r) + ',').join('\n');
  const next = src.slice(0, a + marker.length) + '\n' + literal + src.slice(b);
  fs.writeFileSync(file, next, 'utf8');
  console.log('[D1] airportData.ts updated:', rows.length, 'rows; sources', counts, '; distinct tz', new Set(out.map((r) => r[7])).size);
}

// ─────────────────────────────────────────────────────────────
// D2 注册号前缀 → 国家（marcaicart MIT 快照，紧凑元组表）
// ─────────────────────────────────────────────────────────────
function buildRegistrationPrefix() {
  const pkg = path.join(DATA_DIR, 'package/dist/index.js');
  const src = fs.readFileSync(pkg, 'utf8');
  const m = 'var registrations_default = ';
  const a = src.indexOf(m) + m.length;
  const b = src.indexOf(';\n\n// src/format.ts');
  if (a < m.length || b < 0) throw new Error('registrations_default not found in package');
  const entries = new Function('return (' + src.slice(a, b) + ')')();
  const compact = entries.map((d) => [d.iso2 ?? null, d.country ?? d.name, d.prefixes.join(','), d.noHyphen ? 1 : 0]);

  const header = `/**
 * @file registrationPrefixData.ts — 飞机注册号前缀 → 国家/地区（V4.19.0）
 * @description
 *  数据来源：marcaicart/aircraft-registration-format（npm 0.1.4，2026-12-23 快照，MIT License）
 *  —— 原始数据集源自 flydenity（MIT），按 ITU 国际呼号系列 / ICAO Annex 7 整理。
 *  由 scripts/data/build-tools-data.mjs 生成，请勿手改；${SNAPSHOT} 快照。
 *  每条规则 [iso2 | null, 英文名, 前缀（多个用逗号分隔，保留原始连字符写法）, noHyphen(1=不加连字符) ]。
 *  共 ${compact.length} 条（${compact.filter((c) => c[0]).length} 国家/地区 + ${compact.filter((c) => !c[0]).length} 国际组织），${compact.reduce((n, c) => n + c[2].split(',').length, 0)} 个前缀规则。
 *  本表只做「按前缀推断注册地」，不是官方登记信息。
 */

/** [iso2 | null, 英文名, 前缀列表（逗号分隔）, noHyphen(0|1)] */
export type RegistrationRule = readonly [iso2: string | null, name: string, prefixes: string, noHyphen: 0 | 1];

/** 注册号前缀规则表（与 marcaicart package 的 registrations 数据同序） */
export const REGISTRATION_RULES: readonly RegistrationRule[] = [
${compact.map((c) => '  ' + JSON.stringify(c) + ',').join('\n')}
];
`;
  const out = path.join(ROOT, 'src/shared/registrationPrefixData.ts');
  fs.writeFileSync(out, header, 'utf8');
  console.log('[D2] registrationPrefixData.ts written:', compact.length, 'rules,', Buffer.byteLength(header), 'bytes');
}

// ─────────────────────────────────────────────────────────────
// D3 OPTD 活跃航司码表（939 行）
// ─────────────────────────────────────────────────────────────
function buildAirlineCodes() {
  const lines = fs.readFileSync(path.join(DATA_DIR, 'optd_airlines.csv'), 'utf8').split(/\r?\n/);
  const hdr = lines[0].split('^');
  const ix = Object.fromEntries(hdr.map((c, i) => [c, i]));
  for (const k of ['validity_from', 'validity_to', '3char_code', '2char_code', 'name']) {
    if (ix[k] === undefined) throw new Error('optd_airlines.csv missing column ' + k);
  }
  const rows = [];
  for (let k = 1; k < lines.length; k++) {
    if (!lines[k]) continue;
    const p = lines[k].split('^');
    const vf = (p[ix.validity_from] || '').trim();
    const vt = (p[ix.validity_to] || '').trim();
    if (vf && vf > SNAPSHOT) continue;
    if (vt && vt < SNAPSHOT) continue;
    const iata = (p[ix['2char_code']] || '').trim().toUpperCase();
    const icao = (p[ix['3char_code']] || '').trim().toUpperCase();
    const name = (p[ix.name] || '').trim();
    if (!name) continue;
    rows.push([iata, icao, name]);
  }
  const uniqIata = new Set(rows.map((r) => r[0]).filter(Boolean)).size;
  const uniqIcao = new Set(rows.map((r) => r[1]).filter(Boolean)).size;

  const outDir = path.join(ROOT, 'src/features/tools/data');
  fs.mkdirSync(outDir, { recursive: true });
  const header = `/**
 * @file airlineCodes.ts — 航司代码表（V4.19.0，给 E 代码速查用）
 * @description
 *  数据来源：OpenTravelData optd_airlines.csv（© OpenTravelData，CC BY 4.0）
 *  —— https://github.com/opentraveldata/opentraveldata 。${SNAPSHOT} 快照。
 *  由 scripts/data/build-tools-data.mjs 生成，请勿手改。
 *  按 validity_from / validity_to 过滤出 ${SNAPSHOT} 当天的活跃航司：${rows.length} 行
 *  （唯一 IATA ${uniqIata} 个、唯一 ICAO ${uniqIcao} 个；22 个 IATA 码有 2 条候选，客运/货运等，查询时全部保留）。
 *  字段：[IATA 2 字码（可能为空）, ICAO 3 字码（可能为空）, 航司英文名]。
 *  注：OPTD 没有 country / callsign 字段，本表不含这两项。
 */

/** [IATA 2 字码, ICAO 3 字码, 航司名] */
export type AirlineCodeTuple = readonly [iata: string, icao: string, name: string];

/** OPTD 活跃航司码表（${rows.length} 行） */
export const AIRLINE_CODES: readonly AirlineCodeTuple[] = [
${rows.map((r) => '  ' + JSON.stringify(r) + ',').join('\n')}
];
`;
  fs.writeFileSync(path.join(outDir, 'airlineCodes.ts'), header, 'utf8');
  console.log('[D3] airlineCodes.ts written:', rows.length, 'rows; uniq iata', uniqIata, 'uniq icao', uniqIcao);
}

buildAirportTimezones();
buildRegistrationPrefix();
buildAirlineCodes();
console.log('done.');
