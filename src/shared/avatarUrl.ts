/**
 * @file avatarUrl.ts
 * @description 用户头像地址解析。
 *              后端返回的头像为同源静态路径 `/uploads/...`（nginx 已将 /uploads/ 反代至后端），
 *              必须按原路径加载；原实现统一拼接 `/api` 前缀，导致头像请求 404 并回退为默认图标。
 *              绝对地址（http/https）、data URL、blob URL 原样返回。
 */

/**
 * 将用户头像字段解析为可直接用于 img src 的地址
 * @param url 后端返回的 avatar_url（可能为空）
 * @returns 可展示的头像地址；无头像时返回 null
 */
export function resolveAvatarUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^(?:https?:)?\/\//i.test(trimmed) || /^(?:data|blob):/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}
