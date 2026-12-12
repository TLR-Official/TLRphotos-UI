/**
 * @file avatarUrl.test.ts
 * @description 头像地址解析单元测试：覆盖同源 /uploads 路径、绝对地址、空值与缓存刷新场景。
 */
import { describe, it, expect } from 'vitest';
import { resolveAvatarUrl } from './avatarUrl';

describe('resolveAvatarUrl', () => {
  it('同源 /uploads 路径保持原样，不拼接 /api 前缀', () => {
    expect(resolveAvatarUrl('/uploads/avatar-1.png')).toBe('/uploads/avatar-1.png');
  });

  it('缺少前导斜杠的相对路径补齐为站点根路径', () => {
    expect(resolveAvatarUrl('uploads/avatar-1.png')).toBe('/uploads/avatar-1.png');
  });

  it('绝对地址、data URL、blob URL 原样返回', () => {
    expect(resolveAvatarUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    expect(resolveAvatarUrl('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
    expect(resolveAvatarUrl('blob:https://tlrphotos.com/abc')).toBe('blob:https://tlrphotos.com/abc');
  });

  it('空值与空白字符串返回 null', () => {
    expect(resolveAvatarUrl(null)).toBeNull();
    expect(resolveAvatarUrl(undefined)).toBeNull();
    expect(resolveAvatarUrl('   ')).toBeNull();
  });

  it('新上传头像使用唯一文件名，刷新后不会命中旧缓存', () => {
    const first = resolveAvatarUrl('/uploads/avatar-100-a.png');
    const second = resolveAvatarUrl('/uploads/avatar-200-b.png');
    expect(first).not.toBe(second);
  });
});
