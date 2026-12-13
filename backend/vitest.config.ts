/**
 * @file vitest.config.ts
 * @description 后端测试配置。
 *
 * 背景（V4.16.8 修复）：
 * 此前 backend 没有 vitest 配置，走 Vitest 默认值 —— 满并发（本机 20 核 → 20 worker）
 * + hookTimeout 10s。而每个集成测试套件的 beforeAll 都要 unlink 旧库、新建 sqlite 文件、
 * 跑完整建表迁移并挂载整个 Express app。20 个 worker 同时做这件事时，单次初始化被拖过
 * 10s，于是 `npm test` 稳定报出 12~15 个 "Hook timed out in 10000ms" —— **0 个断言失败**，
 * 属于测试基建造成的假失败，会掩盖真实的回归。
 *
 * 实测对照：
 *   - 默认并发：35 套件中 12~15 个失败，import 累计 406s
 *   - --maxWorkers=4：35 套件 / 550 用例全通过，import 累计 66s
 *
 * 因此在此固定「有限并发 + 放宽 hook 超时」，让 `npm test` 直接可用，
 * 无需每次手工附加 --maxWorkers 参数。
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 集成测试会真实初始化 sqlite 与 Express，必须限制并发避免资源争用
    maxWorkers: 4,
    minWorkers: 1,
    // beforeAll 需要建库 + 迁移 + 挂载 app，10s 在并发下不够用
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // 各套件使用独立 sqlite 文件，彼此不共享状态，可安全并行
    isolate: true,
    include: ['tests/**/*.test.ts'],
    // 测试进程内不需要真实监听端口
    pool: 'threads',
  },
});
