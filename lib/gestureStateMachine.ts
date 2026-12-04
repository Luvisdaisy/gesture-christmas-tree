/**
 * gestureStateMachine.ts
 * ------------------------------------------------------------------
 * 手势状态机（纯函数，无副作用，方便单测）。
 *
 * V3 优先级从高到低：
 *   FOCUSED > GALLERY > AIM > IDLE
 *
 * - 不再有掌心速度通道，状态只决定「自转目标速度 / 粒子散开目标 / 卡片布局」。
 * - 只写 ref 与 uniform，除 focusedCardId 外不触发 React 重渲染。
 */

export type GestureState = "FOCUSED" | "GALLERY" | "AIM" | "IDLE";

export type GestureInput = {
  /** 已聚焦某张卡片 */
  focusActive: boolean;
  /** 捏合激活（带迟滞） */
  pinchActive: boolean;
  /** 画面里检测到手 */
  handPresent: boolean;
  /** 食指当前命中某张卡片（卡片侧算出的候选） */
  aimHit: boolean;
  /** 当前图片数量：0 张时捏合只散开粒子，不进入画廊 */
  photoCount: number;
};

/**
 * AIM 的进入/退出迟滞：进入需连续 2 帧命中；未命中时计数逐帧回退，
 * 因此从 3 掉到 0 需要 3 帧，避免指尖在卡片边缘抖动导致状态反复切换。
 */
const AIM_ENTER_FRAMES = 2;
const AIM_MAX_FRAMES = 4;

export type StateMachineMemory = {
  aimFrames: number;
};

export function createStateMemory(): StateMachineMemory {
  return { aimFrames: 0 };
}

export function resolveGestureState(
  input: GestureInput,
  prev: GestureState,
  mem: StateMachineMemory,
): GestureState {
  const { focusActive, pinchActive, handPresent, aimHit, photoCount } = input;

  // 1) FOCUSED：自转停、画廊冻结、uScatter 保持当前值
  if (focusActive) {
    mem.aimFrames = 0;
    return "FOCUSED";
  }

  // 2) GALLERY：捏合 + 至少 1 张图。0 张时没有画廊可看，只散开粒子
  if (pinchActive && photoCount >= 1) {
    mem.aimFrames = 0;
    return "GALLERY";
  }

  // 3) AIM：食指命中照片并稳定若干帧（自转减速到一半，便于瞄准）
  if (aimHit && handPresent) {
    mem.aimFrames = Math.min(mem.aimFrames + 1, AIM_MAX_FRAMES);
  } else {
    mem.aimFrames = Math.max(mem.aimFrames - 1, 0);
  }

  if (prev === "AIM") {
    return mem.aimFrames > 0 ? "AIM" : "IDLE";
  }
  if (mem.aimFrames >= AIM_ENTER_FRAMES) return "AIM";

  // 4) IDLE：其余情况（含无手），自转照常
  return "IDLE";
}

/**
 * 是否"刚刚进入 GALLERY"（用于一次性重置画廊起始位置）。
 * 放在状态机模块里，保证边沿判定只有一处定义。
 */
export function isGalleryEntry(prev: GestureState, next: GestureState): boolean {
  return next === "GALLERY" && prev !== "GALLERY";
}

/** 该状态下场景自转的目标角速度（rad/s） */
export function spinTargetFor(state: GestureState, baseSpin: number): number {
  switch (state) {
    case "FOCUSED":
    case "GALLERY":
      return 0;
    case "AIM":
      return baseSpin * 0.5;
    default:
      return baseSpin;
  }
}

/**
 * 粒子散开的目标值；null 表示保持当前值（聚焦时冻结）。
 * 注意 0 张图时状态不会是 GALLERY，但捏合仍要能把星光散开，所以直接看 pinch。
 */
export function scatterTargetFor(
  state: GestureState,
  pinchActive: boolean,
): number | null {
  if (state === "FOCUSED") return null;
  return pinchActive ? 1 : 0;
}
