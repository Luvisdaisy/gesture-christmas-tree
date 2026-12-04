/**
 * gestureMath.ts
 * ------------------------------------------------------------------
 * 纯函数数学层：捏合检测（带迟滞）与帧率无关的指数阻尼。
 * 这里不依赖 React / three / MediaPipe，方便单测与调参。
 *
 * V3 起掌心速度通道已删除，场景旋转改由「基线自转 + 状态机」驱动，
 * 相关常量见 lib/constants.ts。
 */

export const TAU = Math.PI * 2;

export type Point2 = { x: number; y: number };

/** 归一化坐标下的两个 landmark 的欧氏距离（MediaPipe 输出 0..1，忽略宽高比） */
export function distance2D(a: Point2, b: Point2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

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

/* ------------------------------------------------------------------ */
/* 捏合检测：迟滞（hysteresis）                                        */
/* ------------------------------------------------------------------ */

export const PINCH_ENTER = 0.06; // < 0.06 视为捏合激活
export const PINCH_EXIT = 0.1; //  > 0.10 视为松开
/** 手指进入画面后需要的稳定帧数，避免刚检测到就误触发 */
const ARM_FRAMES = 2;

export type PinchDetector = {
  /** 输入捏合距离，返回当前是否处于"捏合"状态（内部维护迟滞） */
  update: (pinchDistance: number) => boolean;
  readonly active: boolean;
  reset: () => void;
};

export function createPinchDetector(
  enter = PINCH_ENTER,
  exit = PINCH_EXIT,
): PinchDetector {
  let active = false;
  let armed = 0;
  return {
    update(pinchDistance: number) {
      if (!Number.isFinite(pinchDistance)) {
        active = false;
        armed = 0;
        return false;
      }
      if (armed < ARM_FRAMES) {
        armed += 1;
        return active;
      }
      if (!active && pinchDistance < enter) active = true;
      else if (active && pinchDistance > exit) active = false;
      return active;
    },
    get active() {
      return active;
    },
    reset() {
      active = false;
      armed = 0;
    },
  };
}

/** 捏合强度 0..1，供可视反馈 / 未来扩展使用 */
export function pinchStrength(pinchDistance: number) {
  return clamp(1 - pinchDistance / PINCH_EXIT, 0, 1);
}
