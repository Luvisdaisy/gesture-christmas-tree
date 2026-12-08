/**
 * gestureMath.ts
 * ------------------------------------------------------------------
 * 纯数学工具：帧率无关的指数阻尼 + 常见插值。
 * 这里不依赖 React / three / MediaPipe，方便单测与调参。
 *
 * V4 起捏合通道已删除（改为五指姿态判定，见 lib/fingerPose.ts），
 * 本文件只保留场景动画需要的数学工具。
 */

export const TAU = Math.PI * 2;

export const clamp = (v: number, min: number, max: number) =>
  v < min ? min : v > max ? max : v;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * 帧率无关的指数阻尼。
 * lambda = 1/τ（τ 为时间常数，秒）：λ=5.56 ↔ τ=0.18s，约 0.4s 完成 90%。
 */
export function damp(current: number, target: number, lambda: number, dt: number) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
