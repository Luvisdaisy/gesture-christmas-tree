/**
 * gestureStateMachine.ts
 * ------------------------------------------------------------------
 * 手动与手势输入仲裁、手势状态机。
 *
 * V5 起不再有"瞄准"通道：POINT 直接聚焦离屏幕最近的那张照片（由 PhotoCards 判定），
 * 状态机只负责把它顶到最高优先级。
 *
 *   张掌 OPEN    → 圣诞树（环绕 + 自转）
 *   握拳 FIST    → 画廊（照片排成水平线 + 粒子散开）
 *   仅食指 POINT → 聚焦最近的那张（focusActive 已置位，自转停）
 *   OTHER / NONE → 不表达意图
 *
 * 优先级从高到低：FOCUSED > GALLERY > IDLE
 * - FOCUSED 由 bus.focusActive 驱动：POINT 在就聚焦，POINT 一消失就退出。
 * - GALLERY 由姿态唯一决定；与 POINT 互斥（同一根手指不可能既伸直又弯曲）。
 * - IDLE 兜住 OPEN / OTHER / NONE。
 *
 * 只写 ref 与 uniform，不触发 React 重渲染。
 */

import type { HandPose } from "./fingerPose";

export type GestureState = "FOCUSED" | "GALLERY" | "IDLE";

export type GestureInput = {
  /** 已聚焦某张卡片（PhotoCards 写） */
  focusActive: boolean;
  /** 已去抖的五指姿态 */
  pose: HandPose;
  /** 当前图片数量：0 张时握拳只散开粒子，不进入画廊 */
  photoCount: number;
};

/** 握拳是否构成"画廊意图"（0 张图时没有画廊可看，但粒子仍要散开） */
function isGalleryPose(pose: HandPose, photoCount: number) {
  return pose === "FIST" && photoCount >= 1;
}

export function resolveGestureState(input: GestureInput): GestureState {
  const { focusActive, pose, photoCount } = input;

  // 1) FOCUSED：自转停、画廊冻结、uScatter 保持当前值
  if (focusActive) return "FOCUSED";

  // 2) GALLERY：握拳 + 至少 1 张图。0 张时没有画廊可看，只散开粒子
  if (isGalleryPose(pose, photoCount)) return "GALLERY";

  // 3) IDLE：其余情况（张掌 / 手势不明确 / 无手），自转照常
  return "IDLE";
}

/** 手动选择保持到下一个明确手势。正在保持的手势、丢手和过渡姿态都不抢回控制。 */
export type ViewPose = "OPEN" | "FIST";

export function createSceneInput() {
  let manual: ViewPose | null = null;
  let previous: HandPose = "NONE";
  let pose: HandPose = "NONE";

  return {
    get pose() { return pose; },
    select(next: ViewPose, current: HandPose) {
      previous = current;
      manual = next;
      pose = next;
    },
    // 每帧只在 SceneMotion 仲裁一次，照片和粒子读取同一结果。
    update(raw: HandPose, photoCount: number, filming: boolean) {
      if (filming) {
        pose = raw;
        return pose;
      }
      const gesture = raw === "OPEN" || raw === "FIST" || raw === "POINT";
      if (!photoCount || (gesture && raw !== previous)) manual = null;
      previous = raw;
      pose = manual ?? raw;
      return pose;
    },
  };
}

export type SceneInput = ReturnType<typeof createSceneInput>;

/** 该状态下场景自转的目标角速度（rad/s） */
export function spinTargetFor(state: GestureState, baseSpin: number): number {
  switch (state) {
    case "FOCUSED":
    case "GALLERY":
      return 0;
    default:
      return baseSpin;
  }
}

/**
 * 粒子散开的目标值；null 表示保持当前值（聚焦时冻结）。
 * 注意 0 张图时状态不会是 GALLERY，但握拳仍要能把星光散开，所以直接看姿态。
 */
export function scatterTargetFor(state: GestureState, fistPose: boolean): number | null {
  if (state === "FOCUSED") return null;
  return fistPose ? 1 : 0;
}
