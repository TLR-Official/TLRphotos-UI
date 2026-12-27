import { describe, expect, it } from 'vitest';
import { searchCodes } from './codeLookup';
import { AIRLINE_CODES } from './data/airlineCodes';
import { AIRCRAFT_TYPE_NAMES } from './data/aircraftTypes';

describe('小工具 E：代码速查（V4.19.0 U3）', () => {
  it('数据表规模：航司 939 行 / 唯一 ICAO 828 / 22 个重码 IATA；机型 31 条', () => {
    expect(AIRLINE_CODES).toHaveLength(939);
    expect(new Set(AIRLINE_CODES.map((r) => r[1]).filter(Boolean)).size).toBe(828);
    const dup = new Set<string>();
    const seen = new Set<string>();
    for (const [iata] of AIRLINE_CODES) {
      if (!iata) continue;
      if (seen.has(iata)) dup.add(iata);
      seen.add(iata);
    }
    expect(dup.size).toBe(22);
    expect(AIRCRAFT_TYPE_NAMES).toHaveLength(31);
  });

  it('机场：PEK → 北京首都国际机场（含城市/国家副标题）', () => {
    const hits = searchCodes('PEK', 'airport');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ kind: 'airport', code: 'PEK', code2: 'ZBAA' });
    expect(hits[0].title).toContain('北京首都国际机场');
  });

  it('航司：CA → Air China；重码 LH → 2 个候选（客运 + 货运）', () => {
    const ca = searchCodes('CA', 'airline');
    expect(ca.some((h) => h.title === 'Air China')).toBe(true);
    const lh = searchCodes('LH', 'airline');
    expect(lh.filter((h) => h.title.includes('Lufthansa')).length).toBeGreaterThanOrEqual(2);
    expect(lh.filter((h) => h.title === 'Lufthansa Cargo' || h.title === 'Lufthansa').length).toBe(2);
  });

  it('机型：B738 → 737-800；A20N → A320neo', () => {
    const hits = searchCodes('B738', 'aircraft');
    expect(hits[0]).toMatchObject({ kind: 'aircraft', code: 'B738', title: '737-800' });
    expect(searchCodes('A20N', 'aircraft')[0].title).toBe('A320neo');
  });

  it('小写 / 首尾空白不敏感；空串 → 空', () => {
    expect(searchCodes('  b738 ')[0].title).toBe('737-800');
    expect(searchCodes('pek').some((h) => h.kind === 'airport' && h.code === 'PEK')).toBe(true);
    expect(searchCodes('')).toEqual([]);
    expect(searchCodes('   ')).toEqual([]);
  });

  it('按名称模糊：Air China / 机型名；筛选 kind 互不串类', () => {
    expect(searchCodes('Air China', 'airline').some((h) => h.title === 'Air China')).toBe(true);
    expect(searchCodes('787').every((h) => h.kind === 'aircraft')).toBe(true);
    const airOnly = searchCodes('CA', 'airline');
    expect(airOnly.every((h) => h.kind === 'airline')).toBe(true);
    expect(searchCodes('PEK', 'airline')).toEqual([]);
  });

  it('未收录 → 空数组（不抛错）', () => {
    expect(searchCodes('QQQ999')).toEqual([]);
    expect(searchCodes('ZZZZZZ')).toEqual([]);
  });

  it('结果条数有上限 MAX_HITS（30）', () => {
    expect(searchCodes('a').length).toBeLessThanOrEqual(30);
  });
});
