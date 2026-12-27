/**
 * @file lensFov.ts — B 镜头视场 / 拍摄距离换算（V4.19.0 U1）
 * @description
 *  纯函数 + 14 条画幅预设（数据来自二期调研 note 的传感器表，2026-12-27）。
 *  公式（全部按无限远对焦、直线投影 rectilinear 近似，仅供参考）：
 *    裁切系数 = 43.27 / √(w² + h²)（43.27 mm = 35mm 等效焦距的对角线基准）
 *    等效焦距 = f × 裁切系数
 *    视角 = 2·atan(边长 / (2f))（水平用 w、垂直用 h、对角线用 diag）
 *    填满画面距离 D = W × f / 传感器宽；距离 d 处覆盖尺寸 = d × 边长 / f
 */

/** 一条传感器/画幅预设（尺寸单位 mm） */
export interface SensorPreset {
  id: string;
  /** 展示名，如「35mm 全画幅」 */
  name: string;
  /** 传感器宽（mm） */
  w: number;
  /** 传感器高（mm） */
  h: number;
}

/** 14 条画幅预设（尺寸为标称值；APS-C 各厂不同、手机 inch 命名不是实际对角线） */
export const SENSOR_PRESETS: readonly SensorPreset[] = [
  { id: 'ff', name: '35mm 全画幅', w: 36.0, h: 24.0 },
  { id: 'apsc_canon', name: 'Canon APS-C', w: 22.3, h: 14.9 },
  { id: 'apsc', name: 'APS-C 通用', w: 23.5, h: 15.6 },
  { id: 'apsc_fuji', name: 'Fujifilm X-T5', w: 23.5, h: 15.7 },
  { id: 'm43', name: 'M4/3', w: 17.3, h: 13.0 },
  { id: 'one_inch', name: '1 英寸', w: 13.2, h: 8.8 },
  { id: 'medium_format', name: '中画幅 44×33', w: 43.8, h: 32.9 },
  { id: 'phone_1128', name: '手机 1/1.28″', w: 10.07, h: 7.56 },
  { id: 'phone_1133', name: '手机 1/1.33″', w: 9.6, h: 7.2 },
  { id: 'phone_1155', name: '手机 1/1.55″', w: 8.29, h: 6.22 },
  { id: 'phone_2', name: '手机 1/2″', w: 6.4, h: 4.8 },
  { id: 'phone_23', name: '手机 1/2.3″', w: 6.17, h: 4.55 },
  { id: 'phone_25', name: '手机 1/2.5″', w: 5.76, h: 4.29 },
  { id: 'phone_3', name: '手机 1/3″', w: 4.8, h: 3.6 },
];

/** 快捷焦距（mm） */
export const QUICK_FOCALS = [14, 24, 35, 50, 85, 135, 200, 400] as const;

/** 35mm 等效焦距的对角线基准（CIPA DCG-001 口径） */
export const FULL_FRAME_DIAGONAL = 43.27;

/** 按 id 取预设；未知 id 回退全画幅 */
export function getSensorPreset(id: string): SensorPreset {
  return SENSOR_PRESETS.find((s) => s.id === id) ?? SENSOR_PRESETS[0];
}

/** 传感器对角线（mm） */
export function sensorDiagonal(w: number, h: number): number {
  return Math.hypot(w, h);
}

/** 裁切系数 = 43.27 / 对角线 */
export function cropFactor(w: number, h: number): number {
  return FULL_FRAME_DIAGONAL / sensorDiagonal(w, h);
}

/** 等效焦距（全画幅） = f × 裁切系数 */
export function equivalentFocal(focal: number, w: number, h: number): number {
  return focal * cropFactor(w, h);
}

/** 水平 / 垂直 / 对角线视角（度） */
export function anglesOfView(w: number, h: number, focal: number): { h: number; v: number; d: number } {
  const rad2deg = 180 / Math.PI;
  const angle = (dim: number) => 2 * Math.atan(dim / (2 * focal)) * rad2deg;
  return { h: angle(w), v: angle(h), d: angle(Math.hypot(w, h)) };
}

/**
 * 让宽 objW（m）的目标恰好填满画面（水平方向）所需距离（m）
 * D = W × f / 传感器宽（W、w 单位换算已约掉：objW m × focal mm / sensorW mm → m）
 */
export function fillDistance(objW: number, focal: number, sensorW: number): number {
  return (objW * focal) / sensorW;
}

/** 距离 d（m）处的画面覆盖尺寸（m）：d × 传感器边长(mm) / 焦距(mm) */
export function coverageAtDistance(distance: number, focal: number, sensorDim: number): number {
  return (distance * sensorDim) / focal;
}

/** 焦距是否在可接受范围（UI 输入校验用：4–2000 mm） */
export function isValidFocal(focal: number): boolean {
  return Number.isFinite(focal) && focal >= 4 && focal <= 2000;
}

/** 目标宽度是否有效（m，0.1–100000） */
export function isValidObjectWidth(w: number): boolean {
  return Number.isFinite(w) && w >= 0.1 && w <= 100000;
}
