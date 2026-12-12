/**
 * @file paths.ts
 * @description 后端本地上传目录统一路径。
 *              头像等小型文件存放于 backend/uploads，由 Express 静态目录 /uploads 对外提供；
 *              不同模块（路由 multer、server 静态服务、测试）必须共用本常量，避免各自按
 *              __dirname 推导导致写入目录与读取目录不一致。
 *              支持 UPLOADS_DIR 环境变量覆盖（测试使用临时目录，避免污染仓库）。
 */
import fs from 'fs';
import path from 'path';

/** 本地上传目录绝对路径（默认 backend/uploads） */
export const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, '../../uploads');

// 模块加载时确保目录存在：multer 落盘与静态读取共用同一目录
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
