/**
 * @file registrationPrefix.ts — 飞机注册号前缀 → 国家/地区（V4.19.0 D2）
 * @description
 *  纯本地推断：根据注册号最长的国籍前缀（marcaicart/aircraft-registration-format，MIT，2026-12-23 快照）
 *  推断「注册地（按前缀推断，仅供参考）」。
 *  匹配规则与上游包一致：
 *    - 归一化：trim → 大写 → 去掉所有非 [A-Z0-9] 字符
 *    - 候选：每条规则的前缀去连字符后作为 matchKey；要求 normalized 以它开头，且剩余后缀长度 ≤ 5
 *    - 取 matchKey 最长者；并列时按 PREFERRED_ENTITY 消歧（B 由 resolveBPrefix 按后缀是否为 5 位数字区分台湾/大陆）
 *  只用于「未登录 / adsbdb 未命中 / 请求失败」时的本地补位；adsbdb 命中时以 adsbdb 的注册国家为精确值。
 *  数据在 ./registrationPrefixData.ts（约 9 KB，仅上传相关页面用到时才会被打包/加载）。
 */

import { REGISTRATION_RULES } from './registrationPrefixData';
import type { RegistrationRule } from './registrationPrefixData';

/** 推断结果 */
export interface RegistrationCountry {
  /** ISO 3166-1 alpha-2（国际组织为 null） */
  iso2: string | null;
  /** 中文显示名（国家来自 Intl.DisplayNames，组织用官方英文名） */
  nameZh: string;
  /** 来源标记：前缀推断 */
  source: 'prefix';
}

/** 与上游包一致的后缀最大长度 */
const MAX_SUFFIX_LENGTH = 5;

/** 并列最长 matchKey 时的优先实体（与 marcaicart 0.1.4 相同） */
const PREFERRED_ENTITY: Record<string, string> = {
  '2': 'Guernsey',
  M: 'Isle of Man',
  HB: 'Switzerland',
  CU: 'Cuba',
  SSM: 'Egypt',
  OYH: 'Faroe Islands',
};

/** 上游的 B 前缀消歧：后缀是 5 位纯数字 → 台湾；否则中国大陆 */
function resolveBPrefix(remainder: string): string {
  return /^[0-9]{5}$/.test(remainder) ? 'Taiwan' : 'China';
}

interface Candidate {
  /** 去连字符后的前缀（用于 startsWith 匹配） */
  matchKey: string;
  /** 原始规则（名称、iso2） */
  rule: RegistrationRule;
}

/** 候选表：首次调用时建立（一次性） */
let candidatesCache: Candidate[] | null = null;

function getCandidates(): Candidate[] {
  if (candidatesCache) return candidatesCache;
  const list: Candidate[] = [];
  for (const rule of REGISTRATION_RULES) {
    for (const prefix of rule[2].split(',')) {
      const matchKey = prefix.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (matchKey) list.push({ matchKey, rule });
    }
  }
  candidatesCache = list;
  return list;
}

/** 中文地区名缓存（Intl.DisplayNames 可能不可用 → 回退英文名） */
let regionNames: Intl.DisplayNames | null | undefined;

function zhRegionName(iso2: string, fallback: string): string {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    } catch {
      regionNames = null;
    }
  }
  if (!regionNames) return fallback;
  try {
    const n = regionNames.of(iso2);
    return n && n !== iso2 ? n : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 按注册号前缀推断注册地（本地、离线、不发请求）。
 * @param registration 注册号（大小写/连字符均可；无效或无法识别返回 null）
 */
export function resolveRegistrationCountry(registration: string): RegistrationCountry | null {
  const raw = registration.trim();
  if (!raw || raw === 'N/A' || raw.includes('/')) return null;
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 2) return null;

  const matches = getCandidates().filter(
    (c) => normalized.startsWith(c.matchKey) && normalized.length - c.matchKey.length <= MAX_SUFFIX_LENGTH,
  );
  if (matches.length === 0) return null;

  const maxLen = Math.max(...matches.map((c) => c.matchKey.length));
  const longest = matches.filter((c) => c.matchKey.length === maxLen);
  let chosen = longest[0];
  if (longest.length > 1) {
    const key = longest[0].matchKey;
    const remainder = normalized.slice(key.length);
    const preferred = key === 'B' ? resolveBPrefix(remainder) : PREFERRED_ENTITY[key];
    chosen = longest.find((c) => c.rule[1] === preferred) ?? longest[0];
  }

  const rule = chosen.rule;
  const [iso2, name] = rule;
  return {
    iso2,
    nameZh: iso2 ? zhRegionName(iso2, name) : name,
    source: 'prefix',
  };
}
