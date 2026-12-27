/**
 * @file 小工具注册表（V4.18.0）
 * @description
 *  工具箱首页与 /tools/:toolId 路由共用的工具元数据。
 *  顺序即第一版优先级：A 黄金时刻 → F EXIF 查看器 → D 注册号速查 → G UTC↔本地时间换算（wayfinder #13）。
 *  延后的 B/C/E/H 不在此列 —— 首页不展示「敬请期待」占位。
 */

/** 第一版四个工具的路由 id（即 /tools/:toolId 的 toolId） */
export type ToolId = 'golden-hour' | 'exif' | 'reg-lookup' | 'time-converter';

/** 工具元数据（卡片与页面外壳共用） */
export interface ToolMeta {
  /** 路由 id */
  id: ToolId;
  /** 优先级字母（A/F/D/G，与选型票一致） */
  letter: string;
  /** 工具名 */
  name: string;
  /** 一句话说明 */
  desc: string;
  /** 适用人群标签 */
  audience: string[];
  /** 是否需要登录（仅 D） */
  login: boolean;
}

/** 第一版工具清单，按优先级排序 */
export const TOOLS: readonly ToolMeta[] = [
  {
    id: 'golden-hour',
    letter: 'A',
    name: '黄金时刻 / 太阳方位',
    desc: '选机场与日期，算出日出日落、黄金时刻、蓝调时刻与太阳方位。',
    audience: ['飞友', '摄影者'],
    login: false,
  },
  {
    id: 'exif',
    letter: 'F',
    name: '照片 EXIF 查看器',
    desc: '本地读取照片的拍摄参数（机身、镜头、快门、光圈、ISO），不上传、不落库。',
    audience: ['摄影者', '通用'],
    login: false,
  },
  {
    id: 'reg-lookup',
    letter: 'D',
    name: '注册号速查',
    desc: '输入飞机注册号，查机型、所属航司与注册国家。',
    audience: ['飞友'],
    login: true,
  },
  {
    id: 'time-converter',
    letter: 'G',
    name: 'UTC ↔ 本地时间换算',
    desc: '拍机日志与 ADS-B 的 UTC 时间，和本地时间互相换算。',
    audience: ['飞友'],
    login: false,
  },
];

/** 按 id 取工具元数据；未知 id 返回 undefined */
export function getTool(id: string): ToolMeta | undefined {
  return TOOLS.find((t) => t.id === id);
}
