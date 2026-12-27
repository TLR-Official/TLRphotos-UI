/**
 * @file exposure.ts — C 曝光 / 快门速算（V4.19.0 U2）
 * @description
 *  纯公式，无外部数据：
 *    EV（曝光设置，ISO 无关） = log2(N² / t)，EV 0 = f/1.0、1 s
 *    场景 EV100 = EV设置 − log2(ISO / 100)
 *    Sunny 16：f/16，快门 ≈ 1/ISO 秒（ISO 100 → 1/125 s 附近，±1/3 档）
 *    ND：档数 = log2(倍数)；加 ND 后快门 = 原快门 × 倍数（ND1024 = OD 3.0 = 10 档）
 *    冻结运动（Brisk 模型）：N ≥ F·V / (D·C)，C = 20 µm（全画幅经验值；小画幅 C 除以裁切系数）
 *    手持安全快门：1 / (焦距 × 裁切系数) 秒
 *  均为估算，仅供参考。
 */

/** 全画幅经验弥散圆（mm）：20 µm */
export const BRISK_C_MM = 0.02;

/** 曝光设置 EV = log2(N² / t)（N 为 f 数，t 为秒） */
export function evFromSettings(aperture: number, shutterSeconds: number): number {
  return Math.log2((aperture * aperture) / shutterSeconds);
}

/** 场景 EV100 = EV设置 − log2(ISO / 100) */
export function ev100FromSettings(aperture: number, shutterSeconds: number, iso: number): number {
  return evFromSettings(aperture, shutterSeconds) - Math.log2(iso / 100);
}

/** Sunny 16 建议：光圈 f/16、快门 ≈ 1/ISO（秒） */
export function sunny16(iso: number): { aperture: number; shutterSeconds: number } {
  return { aperture: 16, shutterSeconds: 1 / iso };
}

/** ND 倍率 → 档数（ND1024 → 10 档） */
export function ndStops(factor: number): number {
  return Math.log2(factor);
}

/** 加 ND 后的快门（秒） = 原快门 × 倍率 */
export function applyNd(shutterSeconds: number, factor: number): number {
  return shutterSeconds * factor;
}

/**
 * 冻结横向运动所需的最快快门（秒）。Brisk：N ≥ F·V / (D·C)
 * @param focalMm 焦距 mm
 * @param speedMs 目标横向速度 m/s
 * @param distanceM 拍摄距离 m
 * @param crop 裁切系数（全画幅 = 1；小传感器 C 除以裁切系数 → 分母乘 crop）
 * @returns 秒（如 0.0008 = 1/1250 s）；参数非法返回 null
 */
export function freezeShutterSeconds(focalMm: number, speedMs: number, distanceM: number, crop = 1): number | null {
  if (![focalMm, speedMs, distanceM, crop].every((v) => Number.isFinite(v) && v > 0)) return null;
  const n = (focalMm * speedMs * crop) / (distanceM * BRISK_C_MM);
  if (!Number.isFinite(n) || n <= 0) return null;
  return 1 / n;
}

/** 手持安全快门（秒）= 1 / (焦距 × 裁切系数) */
export function handheldMinShutterSeconds(focalMm: number, crop = 1): number | null {
  if (!Number.isFinite(focalMm) || focalMm <= 0 || !Number.isFinite(crop) || crop <= 0) return null;
  return 1 / (focalMm * crop);
}

/** 把秒格式化为「1/125 s」或「8.19 s」（无效返回 '—'） */
export function formatShutter(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds >= 0.5) return `${Number(seconds.toFixed(2))} s`;
  return `1/${Math.round(1 / seconds)} s`;
}

/** 常用 ND 档位（倍率） */
export const ND_FACTORS: readonly number[] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];

/** 相机上常见的整档快门（秒）——用于 Sunny 16 的最近档提示 */
const COMMON_SHUTTERS = [1 / 8000, 1 / 4000, 1 / 2000, 1 / 1000, 1 / 500, 1 / 250, 1 / 125, 1 / 60, 1 / 30, 1 / 15, 1 / 8, 1 / 4, 1 / 2, 1];

/** 取相机上最接近的常见快门档（秒） */
export function nearestCommonShutter(seconds: number): number | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  let best = COMMON_SHUTTERS[0];
  for (const s of COMMON_SHUTTERS) {
    // 按对数距离比较（档位是等比序列）
    if (Math.abs(Math.log2(s / seconds)) < Math.abs(Math.log2(best / seconds))) best = s;
  }
  return best;
}
