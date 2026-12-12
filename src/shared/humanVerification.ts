/**
 * @file humanVerification.ts
 * @description 人机验证前端总开关（V4.16.2 临时撤销 Cloudflare Turnstile 使用）。
 *              构建时读取 VITE_HUMAN_VERIFICATION_ENABLED：
 *              - 默认（未设置）为开启；
 *              - 设为 false 时隐藏全部 Turnstile 组件、跳过前端令牌必填校验。
 *              与后端 HUMAN_VERIFICATION_ENABLED 开关配套使用：
 *              后端关闭校验后，前端需同步隐藏挑战，避免用户被无法加载的组件阻塞。
 */

/** 当前构建是否启用 Cloudflare Turnstile 人机验证 */
export const HUMAN_VERIFICATION_ENABLED =
  import.meta.env.VITE_HUMAN_VERIFICATION_ENABLED !== 'false';
