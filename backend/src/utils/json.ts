/**
 * @file json.ts
 * @description 数据库 JSON 字段的安全解析工具。
 *
 * 背景：SQLite 中 `tags`、`structured_tags`、`watermark_config`、`capabilities`、
 * `options`、`custom_fields` 等字段以 JSON 字符串存储。历史上多处直接调用
 * `JSON.parse`，一旦字段损坏（旧格式数据、迁移中断、手工改库、写入截断），
 * 解析异常会一路冒泡到路由的 catch，导致整个页面/列表 500。
 *
 * 本模块提供统一的安全解析入口：任何非法输入都退化为调用方指定的兜底值，
 * 绝不抛异常。写入侧无需改动，仅收敛读取侧。
 */

/**
 * 安全解析 JSON 字符串。
 *
 * @param raw - 数据库原始值（非字符串或空串直接返回兜底值）
 * @param fallback - 解析失败或校验不通过时返回的兜底值
 * @param validate - 可选类型守卫；返回 false 时同样使用兜底值
 * @returns 解析结果或兜底值
 *
 * @example
 * const tags = parseJson<string[]>(row.tags, [], Array.isArray);
 */
export function parseJson<T>(
  raw: unknown,
  fallback: T,
  validate?: (value: unknown) => boolean
): T {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

/**
 * 安全解析 JSON 对象（非数组、非 null）。
 *
 * @param raw - 数据库原始值
 * @param fallback - 兜底对象，默认空对象
 * @returns 解析出的对象或兜底值
 */
export function parseJsonObject<T extends Record<string, unknown>>(
  raw: unknown,
  fallback: T = {} as T
): T {
  return parseJson<T>(raw, fallback, (v) => typeof v === 'object' && v !== null && !Array.isArray(v));
}

/**
 * 安全解析 JSON 字符串数组。
 *
 * 仅保留字符串元素，与 `parsePhotoTags` 的过滤口径一致，
 * 但**不做**「空格分隔旧格式」的兼容（需要该兼容时请用 parsePhotoTags）。
 *
 * @param raw - 数据库原始值
 * @param fallback - 兜底数组，默认空数组
 * @returns 字符串数组
 */
export function parseJsonStringArray(raw: unknown, fallback: string[] = []): string[] {
  return parseJson<string[]>(raw, fallback, Array.isArray)?.filter(
    (item): item is string => typeof item === 'string'
  ) ?? fallback;
}
