import { describe, expect, it } from 'vitest';
import { resolveRegistrationCountry } from './registrationPrefix';

describe('注册号前缀 → 国家/地区（V4.19.0 D2）', () => {
  it('常见国家前缀：B / N / JA / VH / 9V / HL / EI / F / D', () => {
    expect(resolveRegistrationCountry('B-1234')).toMatchObject({ iso2: 'CN', nameZh: '中国' });
    expect(resolveRegistrationCountry('N12345')).toMatchObject({ iso2: 'US', nameZh: '美国' });
    expect(resolveRegistrationCountry('JA801A')).toMatchObject({ iso2: 'JP', nameZh: '日本' });
    expect(resolveRegistrationCountry('VH-OQA')).toMatchObject({ iso2: 'AU', nameZh: '澳大利亚' });
    expect(resolveRegistrationCountry('9V-SKA')).toMatchObject({ iso2: 'SG', nameZh: '新加坡' });
    expect(resolveRegistrationCountry('HL7722')).toMatchObject({ iso2: 'KR', nameZh: '韩国' });
    expect(resolveRegistrationCountry('EI-DAA')).toMatchObject({ iso2: 'IE', nameZh: '爱尔兰' });
    expect(resolveRegistrationCountry('F-GZCA')).toMatchObject({ iso2: 'FR', nameZh: '法国' });
    expect(resolveRegistrationCountry('D-ABCD')).toMatchObject({ iso2: 'DE', nameZh: '德国' });
  });

  it('B 前缀歧义：5 位数字后缀 → 台湾，其余 → 中国大陆', () => {
    expect(resolveRegistrationCountry('B-12345')?.iso2).toBe('TW');
    expect(resolveRegistrationCountry('B-1234')?.iso2).toBe('CN');
    expect(resolveRegistrationCountry('B-30AA')?.iso2).toBe('CN');
  });

  it('港 / 澳 / 瑞士等连字符与并列前缀', () => {
    expect(resolveRegistrationCountry('B-HAB')?.iso2).toBe('HK');
    expect(resolveRegistrationCountry('B-KAA')?.iso2).toBe('HK');
    expect(resolveRegistrationCountry('B-LAA')?.iso2).toBe('HK');
    expect(resolveRegistrationCountry('B-MAA')?.iso2).toBe('MO');
    expect(resolveRegistrationCountry('HB-JAA')?.iso2).toBe('CH');
  });

  it('国际组织：iso2 为 null，名称为官方英文名', () => {
    const un = resolveRegistrationCountry('4Uabc');
    expect(un).toMatchObject({ iso2: null, nameZh: 'United Nations' });
    expect(un?.source).toBe('prefix');
  });

  it('大小写、空格、连字符归一化', () => {
    expect(resolveRegistrationCountry('  n-12345 ')?.iso2).toBe('US');
    expect(resolveRegistrationCountry('b-1234')?.iso2).toBe('CN');
  });

  it('无效 / N/A / 未收录前缀 → null（不抛错）', () => {
    expect(resolveRegistrationCountry('')).toBeNull();
    expect(resolveRegistrationCountry('   ')).toBeNull();
    expect(resolveRegistrationCountry('N/A')).toBeNull();
    expect(resolveRegistrationCountry('not-a-registration')).toBeNull();
    expect(resolveRegistrationCountry('QQQ999')).toBeNull();
    expect(resolveRegistrationCountry('B')).toBeNull();
  });
});
