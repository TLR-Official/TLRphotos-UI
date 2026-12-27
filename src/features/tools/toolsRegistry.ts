/**
 * @file 小工具注册表（V4.18.0；V4.19.0 扩到 8 个工具）
 * @description
 *  工具箱首页与 /tools/:toolId 路由共用的工具元数据。
 *  顺序（V4.19.0，wayfinder #19 定稿）：A 黄金时刻 → F EXIF → D 注册号速查 → G UTC 换算 → B 镜头视场 → C 曝光速算 → E 代码速查 → H 上传前自检。
 *  八张卡单网格（桌面 2 列 × 4 行、移动端单列）；只有 D 需要登录（login: true）。
 */

/** 8 个工具的路由 id（即 /tools/:toolId 的 toolId） */
export type ToolId =
  | 'golden-hour'
  | 'exif'
  | 'reg-lookup'
  | 'time-converter'
  | 'lens-fov'
  | 'exposure'
  | 'code-lookup'
  | 'upload-check';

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

/** 全部 8 个工具（单网格，顺序即展示顺序） */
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
  {
    id: 'lens-fov',
    letter: 'B',
    name: '镜头视场 / 拍摄距离换算',
    desc: '选传感器与焦距，算等效焦距、视角，以及多远能拍满画面。',
    audience: ['摄影者'],
    login: false,
  },
  {
    id: 'exposure',
    letter: 'C',
    name: '曝光 / 快门速算',
    desc: 'EV、Sunny 16、ND 换算与冻结运动快门，快速估出曝光组合。',
    audience: ['摄影者'],
    login: false,
  },
  {
    id: 'code-lookup',
    letter: 'E',
    name: '代码速查',
    desc: '输入机场、航司或机型代码，速查对应的名称与信息。',
    audience: ['飞友'],
    login: false,
  },
  {
    id: 'upload-check',
    letter: 'H',
    name: '上传前图片自检',
    desc: '上传前对照规则自查：格式、大小、尺寸、比例与 EXIF 方向。',
    audience: ['通用'],
    login: false,
  },
];

/** 按 id 取工具元数据；未知 id 返回 undefined */
export function getTool(id: string): ToolMeta | undefined {
  return TOOLS.find((t) => t.id === id);
}
