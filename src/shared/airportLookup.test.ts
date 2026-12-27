import { describe, expect, it } from 'vitest';
import {
  formatAirportLocation,
  isAirportCode,
  lookupAirport,
  normalizeAirportCode,
} from './airportLookup';

describe('机场识别', () => {
  it('IATA 与 ICAO 均可命中同一机场', async () => {
    const byIata = await lookupAirport('SZX');
    const byIcao = await lookupAirport('ZGSZ');
    expect(byIata?.name).toBe('深圳宝安国际机场');
    expect(byIcao?.name).toBe('深圳宝安国际机场');
    expect(byIata?.iata).toBe('SZX');
    expect(byIata?.icao).toBe('ZGSZ');
    expect(byIata?.country).toBe('CN');
  });

  it('V4.18.0：命中结果带经纬度（供小工具 A 用）', async () => {
    const match = await lookupAirport('SZX');
    expect(typeof match?.lat).toBe('number');
    expect(typeof match?.lon).toBe('number');
    // 深圳宝安国际机场约 22.64N, 113.81E
    expect(match!.lat).toBeGreaterThan(22);
    expect(match!.lat).toBeLessThan(23);
    expect(match!.lon).toBeGreaterThan(113);
    expect(match!.lon).toBeLessThan(115);
  });

  it('V4.19.0：命中结果带 IANA 时区（供小工具 A 自动切时区）', async () => {
    expect((await lookupAirport('SZX'))?.tz).toBe('Asia/Shanghai');
    expect((await lookupAirport('PEK'))?.tz).toBe('Asia/Shanghai');
    // CN 统一 Asia/Shanghai（不采用 OPTD 的 Asia/Urumqi）
    expect((await lookupAirport('URC'))?.tz).toBe('Asia/Shanghai');
    expect((await lookupAirport('HND'))?.tz).toBe('Asia/Tokyo');
    expect((await lookupAirport('JFK'))?.tz).toBe('America/New_York');
    expect((await lookupAirport('HKG'))?.tz).toBe('Asia/Hong_Kong');
    expect((await lookupAirport('TPE'))?.tz).toBe('Asia/Taipei');
  });

  it('代码大小写与首尾空白不敏感', async () => {
    const match = await lookupAirport('  szx ');
    expect(match?.iata).toBe('SZX');
  });

  it('非完整代码不命中', async () => {
    expect(await lookupAirport('')).toBeNull();
    expect(await lookupAirport('SZ')).toBeNull();
    expect(await lookupAirport('SZXA1')).toBeNull();
    expect(await lookupAirport('N/A')).toBeNull();
    expect(await lookupAirport('深圳宝安国际机场')).toBeNull();
  });

  it('未收录的完整代码返回 null', async () => {
    expect(await lookupAirport('QQQ')).toBeNull();
    expect(await lookupAirport('ZZZZ')).toBeNull();
  });

  it('isAirportCode 仅接受 3 位 IATA 或 4 位 ICAO', () => {
    expect(isAirportCode('SZX')).toBe(true);
    expect(isAirportCode('zgsz')).toBe(true);
    expect(isAirportCode('SZ')).toBe(false);
    expect(isAirportCode('SZXZZ')).toBe(false);
    expect(isAirportCode('N/A')).toBe(false);
  });

  it('normalizeAirportCode 统一大写并去空白', () => {
    expect(normalizeAirportCode(' pek ')).toBe('PEK');
  });

  it('回填文案包含名称与代码', () => {
    expect(
      formatAirportLocation({
        iata: 'SZX',
        icao: 'ZGSZ',
        name: '深圳宝安国际机场',
        city: 'Shenzhen',
        country: 'CN',
        lat: 22.6393,
        lon: 113.8107,
        tz: 'Asia/Shanghai',
      }),
    ).toBe('深圳宝安国际机场（SZX）');
  });
});
