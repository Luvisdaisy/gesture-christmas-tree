/**
 * constants.ts
 * ------------------------------------------------------------------
 * 集中放可调参数：自转速度、画廊滚动速度、卡片尺寸、环绕半径、
 * 画廊平面位置、纹理长边上限。改观感只改这里。
 */

/** 海报、二维码和视频统一使用正式部署地址。 */
export const SITE_URL = "https://christmas-tree.haotiantzz.me/";

/* ------------------------------------------------------------------ */
/* 速度：随图片数量线性插值                                            */
/* 自转：图片越少 → 每张更该被快速轮到 → 更快；图片越多 → 每张停留更久 → 更慢 */
/* 画廊：反过来，图片越多 → 滚动越快（长条画廊要有"流动感"）           */
/* ------------------------------------------------------------------ */

export const MAX_CARDS = 10;

export const DEFAULT_SPEEDS = { spinMultiplier: 1, galleryMultiplier: 1 };

/** 自转速度（rad/s） */
export const SPIN_SPEED = {
  EMPTY: 0.2, // 0 张：0.2 rad/s，约 31s/圈
  FAST: 0.7, // 1 张：约 9s/圈
  SLOW: 0.12, // 10 张：约 52s/圈
  MAX_COUNT: MAX_CARDS,
} as const;

/**
 * 自转目标速度：0 张走固定值，1~10 张线性插值。
 * 纯函数、O(1)，可以每帧调用。
 */
export function getSpinTarget(photoCount: number): number {
  if (photoCount <= 0) return SPIN_SPEED.EMPTY;
  if (photoCount >= SPIN_SPEED.MAX_COUNT) return SPIN_SPEED.SLOW;
  const t = (photoCount - 1) / (SPIN_SPEED.MAX_COUNT - 1); // 0 → 1
  return SPIN_SPEED.FAST + (SPIN_SPEED.SLOW - SPIN_SPEED.FAST) * t;
}

/** 画廊滚动速度（单位/秒）：图片越多越快 */
export const GALLERY_SPEED = {
  SLOW: 1.6, // 2 张：起步速度（原 1.2，整体调快；2 张时约 2.7s/张）
  FAST: 3.2, // 10 张：最快（约 1.3s/张）
  MIN_COUNT: 2, // 低于 2 张不滚动
  MAX_COUNT: MAX_CARDS,
} as const;

/**
 * 画廊滚动目标速度：< 2 张恒为 0（单张固定居中，避免"从右侧消失再从左侧出现"）。
 * 2~10 张之间从 SLOW 线性加速到 FAST —— 张数越多，滚动越快。
 */
export function getGallerySpeedTarget(photoCount: number): number {
  if (photoCount < GALLERY_SPEED.MIN_COUNT) return 0;
  if (photoCount >= GALLERY_SPEED.MAX_COUNT) return GALLERY_SPEED.FAST;
  const t =
    (photoCount - GALLERY_SPEED.MIN_COUNT) /
    (GALLERY_SPEED.MAX_COUNT - GALLERY_SPEED.MIN_COUNT);
  return GALLERY_SPEED.SLOW + (GALLERY_SPEED.FAST - GALLERY_SPEED.SLOW) * t;
}

/** 速度本身的阻尼：λ=1.5 ≈ 2s 完成 95% 过渡，图片增删时不跳速 */
export const LAMBDA_SPEED = 1.5;

/** 卡片在场景中的最大宽高，实际尺寸随照片比例变化 */
export const CARD_W = 3.4;
export const CARD_H = CARD_W / 1.5;

/** 环绕半径：中下部最宽（9.5–11） */
export const RING_R_MAX = 11;
export const RING_R_MIN = 9.5;
/** 半径抛物线的峰值高度（树身中下部） */
export const RING_WIDEST_Y = 0.8;

/** 卡片高度分布范围（树身中下部） */
export const CARD_Y_MIN = -1.5;
export const CARD_Y_MAX = 4.5;
/** 超过这个数量就分两圈，避免单圈角度间距过小 */
export const TWO_RING_THRESHOLD = 8;

/** 画廊：正对相机的水平平面（相机在 z≈20） */
export const GALLERY_Y = 3.0;
export const GALLERY_Z = 12;
/** 卡片水平间距 = 卡片宽 × 1.25 */
export const GALLERY_SPACING_RATIO = 1.25;
/** 画廊可见宽度至少要达到屏幕可见宽度的多少倍（稀疏分布，不复制克隆） */
export const GALLERY_MIN_SPAN_RATIO = 1.5;
/** 边缘羽化：|ndc.x| 超过这个值开始淡出，到屏幕边缘降到 0.15 */
export const GALLERY_FEATHER_START = 0.7;
export const GALLERY_FEATHER_MIN = 0.15;

/** 聚焦：相机前方 7.6 处 → 2.4 倍（5.5 会让 3:2 卡片超出 16:9 画幅） */
export const FOCUS_DISTANCE = 7.6;
export const FOCUS_SCALE_MAX = 2.4;
/** 非聚焦卡片压暗到 0.12 */
export const DIM_OPACITY = 0.12;
/**
 * 只有环绕形态才允许 POINT 触发聚焦：galleryBlend 低于此值 = 已回到环上。
 * 画廊态 / 环绕↔画廊过渡中指着照片都不抢焦点，避免卡片飞行途中被拽出来。
 */
export const FOCUS_RING_MAX_BLEND = 0.15;

/* ------------------------------------------------------------------ */
/* 五指姿态判定（详见 lib/fingerPose.ts）                               */
/* ------------------------------------------------------------------ */

/**
 * straightness = |指尖 − 指根| / 骨链总长：1 = 完全笔直，握拳约 0.4。
 * 进入 / 退出用两个不同阈值，中间是死区（落在死区的帧不改变上一次判定）。
 */
export const POSE = {
  /** ≥ 该值视为伸直 */
  STRAIGHT_ENTER: 0.88,
  /** ≤ 该值视为弯曲 */
  STRAIGHT_EXIT: 0.74,
  /** 单根手指要连续几帧同向才提交（16fps ≈ 62ms/帧） */
  FINGER_COMMIT_FRAMES: 2,
  /** 整个姿态要连续几帧一致才提交；与逐指去抖串起来 ≈3 帧 ≈190ms 完成切换 */
  POSE_COMMIT_FRAMES: 2,
  /** 连续丢几帧才认为手离开（单帧漏检不打断） */
  HAND_LOST_FRAMES: 2,
  /** 归一化手掌尺寸下限（wrist→中指 MCP），太小说明手太远 */
  MIN_PALM_SIZE: 0.04,
  /** HandLandmarker 手性置信度下限 */
  MIN_HAND_SCORE: 0.6,
} as const;

/** 纹理长边上限：移动端、低画质及满额批次使用小纹理 */
export const TEXTURE_HIGH = 1024;
export const TEXTURE_LOW = 768;

/** 阻尼系数（λ = 1/τ） */
export const LAMBDA_CARD = 6; // 卡片位置/缩放/透明度
export const LAMBDA_GALLERY = 5; // 环绕 ↔ 画廊的形态过渡（约 0.6s）
export const LAMBDA_SPIN = 3; // 自转角速度（约 1s 到位）

/**
 * 环绕半径随高度变化：中下部最宽，往上收。
 * 抛物线 + 上下限，保证 9.5 ≤ r ≤ 11。
 */
export function ringRadiusForY(y: number) {
  const t = (y - RING_WIDEST_Y) / 3.2;
  const r = RING_R_MAX - (RING_R_MAX - RING_R_MIN) * t * t;
  return Math.min(RING_R_MAX, Math.max(RING_R_MIN, r));
}
