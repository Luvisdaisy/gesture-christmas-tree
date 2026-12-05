/**
 * fingerPose.ts
 * ------------------------------------------------------------------
 * 五指姿态判定层（纯函数 + 一个小状态机，不依赖 React / three / MediaPipe）。
 *
 * 判定思路：不用「指尖到掌心距离」这类受手指朝向影响的量，改用**弦长 / 骨链长**：
 *
 *   straightness(finger) = |tip − root| / Σ|关节间距|
 *
 * - 完全伸直 ≈ 1.00（分子等于分母）
 * - 正常握拳 ≈ 0.35~0.55（指节折起来，弦长只剩骨链的一半左右）
 * - 与手的朝向、离相机远近、左右手完全无关（分子分母同比缩放）
 * - 优先用 worldLandmarks（米制 3D），避免手指指向相机时的透视前缩
 *
 * 三层去抖（对应「误触边界」）：
 *   1. 每根手指：进入伸直 / 弯曲都要连续 FINGER_COMMIT_FRAMES 帧；
 *      落在 [STRAIGHT_EXIT, STRAIGHT_ENTER] 死区里的帧不提交，保留上一次判定。
 *   2. 整个姿态：新姿态要连续 POSE_COMMIT_FRAMES 帧才提交，过渡帧一律不切状态。
 *      两级串联后，从张掌切到握拳约需 3 帧（≈190ms）。
 *   3. 丢手：连续 HAND_LOST_FRAMES 帧没检测到才发布 NONE，单帧漏检不打断交互。
 */

import { POSE } from "./constants";

export type Vec3 = { x: number; y: number; z: number };

export type FingerName = "thumb" | "index" | "middle" | "ring" | "pinky";
export const FINGER_NAMES: readonly FingerName[] = [
  "thumb",
  "index",
  "middle",
  "ring",
  "pinky",
] as const;

/** 每根手指的关节点链：root → … → tip（MediaPipe 21 点标准拓扑） */
export const FINGER_CHAINS: Record<FingerName, readonly number[]> = {
  thumb: [1, 2, 3, 4], // CMC → MCP → IP → TIP
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

export const WRIST = 0;
export const MIDDLE_MCP = 9;
export const INDEX_TIP = 8;

/**
 * 逐指状态：伸直 / 弯曲 / 还没结论。
 * 只要有一根"该伸直的手指"处于 unknown，姿态就判为 OTHER —— 宁可不切，也不猜。
 */
export type FingerPhase = "extended" | "curled" | "unknown";

export type HandPose = "OPEN" | "FIST" | "POINT" | "OTHER" | "NONE";

export type PoseFrame = {
  /** 已提交的稳定姿态（下游只认这个） */
  pose: HandPose;
  /** 本帧原始判断（仅调试 / HUD 用） */
  candidate: HandPose;
  /** 已提交的逐指状态 */
  fingers: Record<FingerName, FingerPhase>;
  /** 逐指伸直度 0..1（调试 / 阈值调参用） */
  straightness: Record<FingerName, number>;
  /** 本帧姿态是否刚刚提交变化 */
  changed: boolean;
};

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 弦长 / 骨链长，0..1；1 = 完全笔直 */
export function fingerStraightness(
  points: readonly Vec3[],
  chain: readonly number[],
): number {
  if (points.length < 21 || chain.length < 2) return 0;
  const root = points[chain[0]];
  const tip = points[chain[chain.length - 1]];
  if (!root || !tip) return 0;

  let path = 0;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = points[chain[i]];
    const b = points[chain[i + 1]];
    if (!a || !b) return 0;
    path += dist3(a, b);
  }
  if (!(path > 1e-6)) return 0;
  const ratio = dist3(root, tip) / path;
  return ratio > 1 ? 1 : ratio;
}

/**
 * 姿态分类（互斥，唯一出口）：
 *
 *   POINT  仅食指伸直，中/无名/小指弯曲   —— 瞄准、驻留聚焦
 *   OPEN   四指全部伸直                   —— 圣诞树（环绕 + 自转）
 *   FIST   四指全部弯曲                   —— 画廊
 *   OTHER  其余（含任何一根不确定）       —— 不改变交互状态
 *
 * 关于拇指：五指都会算伸直度并写进 bus（HUD / 调参用），但**不参与**姿态分类。
 * 原因是单目下拇指的骨链几乎总是斜着叠在掌心前，弦长/骨链长落在 0.7~0.8 的死区，
 * 既判不成"伸直"也判不成"弯曲"；把它塞进条件只会让张掌/握拳变成时灵时不灵。
 * 同理 FIST 容忍"拇指外翘"，POINT 也忽略拇指。
 *
 * POINT / OPEN / FIST 在构造上互斥（同一根手指不可能既伸直又弯曲），
 * 判断顺序只作为防御，不承担消歧职责。
 */
export function classifyPose(fingers: Record<FingerName, FingerPhase>): HandPose {
  const { index, middle, ring, pinky } = fingers;

  if (index === "extended" && middle === "curled" && ring === "curled" && pinky === "curled") {
    return "POINT";
  }
  if (
    index === "extended" &&
    middle === "extended" &&
    ring === "extended" &&
    pinky === "extended"
  ) {
    return "OPEN";
  }
  if (index === "curled" && middle === "curled" && ring === "curled" && pinky === "curled") {
    return "FIST";
  }
  return "OTHER";
}

function emptyFingers<T>(value: T): Record<FingerName, T> {
  return {
    thumb: value,
    index: value,
    middle: value,
    ring: value,
    pinky: value,
  };
}

export type PoseDetector = {
  /** points 传 null 表示这一帧没拿到可信的手 */
  update: (points: readonly Vec3[] | null) => PoseFrame;
  reset: () => void;
  readonly pose: HandPose;
};

export function createPoseDetector(): PoseDetector {
  let pose: HandPose = "NONE";
  let candidate: HandPose = "NONE";
  let poseStreak = 0;
  let missStreak = 0;

  const fingers = emptyFingers<FingerPhase>("unknown");
  const straightness = emptyFingers(0);
  const pending = emptyFingers<{ phase: FingerPhase; count: number }>({
    phase: "unknown",
    count: 0,
  });

  const snapshot = (changed: boolean): PoseFrame => ({
    pose,
    candidate,
    fingers: { ...fingers },
    straightness: { ...straightness },
    changed,
  });

  return {
    update(points) {
      if (!points || points.length < 21) {
        // 丢手宽限：单帧漏检不发布 NONE，避免推理抖动把画廊/聚焦打断
        missStreak += 1;
        if (missStreak >= POSE.HAND_LOST_FRAMES) {
          pose = "NONE";
          candidate = "NONE";
          poseStreak = 0;
          for (const name of FINGER_NAMES) {
            fingers[name] = "unknown";
            straightness[name] = 0;
            pending[name] = { phase: "unknown", count: 0 };
          }
          return snapshot(true);
        }
        return snapshot(false);
      }

      missStreak = 0;

      for (const name of FINGER_NAMES) {
        const s = fingerStraightness(points, FINGER_CHAINS[name]);
        straightness[name] = s;

        const raw: FingerPhase =
          s >= POSE.STRAIGHT_ENTER ? "extended" : s <= POSE.STRAIGHT_EXIT ? "curled" : "unknown";

        if (raw === "unknown") {
          // 死区：不提交，保留上一次判定（迟滞的来源）
          pending[name] = { phase: "unknown", count: 0 };
          continue;
        }
        if (raw === fingers[name]) {
          pending[name] = { phase: raw, count: 0 };
          continue;
        }
        const count = pending[name].phase === raw ? pending[name].count + 1 : 1;
        pending[name] = { phase: raw, count };
        if (count >= POSE.FINGER_COMMIT_FRAMES) fingers[name] = raw;
      }

      const next = classifyPose(fingers);
      candidate = next;

      let changed = false;
      if (next === pose) {
        poseStreak = 0;
      } else if (++poseStreak >= POSE.POSE_COMMIT_FRAMES) {
        pose = next;
        poseStreak = 0;
        changed = true;
      }

      return snapshot(changed);
    },

    reset() {
      pose = "NONE";
      candidate = "NONE";
      poseStreak = 0;
      missStreak = 0;
      for (const name of FINGER_NAMES) {
        fingers[name] = "unknown";
        straightness[name] = 0;
        pending[name] = { phase: "unknown", count: 0 };
      }
    },

    get pose() {
      return pose;
    },
  };
}

/** 归一化坐标系下的手掌尺寸（wrist → 中指 MCP）：判断手是否太远 / 太小 */
export function palmSize(points: readonly Vec3[]): number {
  const a = points[WRIST];
  const b = points[MIDDLE_MCP];
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}
