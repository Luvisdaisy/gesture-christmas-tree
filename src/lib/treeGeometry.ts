/**
 * treeGeometry.ts
 * ------------------------------------------------------------------
 * 生成 45,000 个粒子的两套坐标（target = 圣诞树圆锥，chaos = 球形散落）
 * 以及颜色 / 尺寸 / 相位。全部写入 Float32Array，供 BufferGeometry 直接上传。
 *
 * 设计要点：
 * 1. 用确定性随机（mulberry32），保证每次构建一致，固定树顶和灯带配额，
 *    让直接生成低档和运行时截断高档得到相同的粒子。
 * 2. 圆锥内采样按体积均匀：y 的 CDF ∝ 1-(1-h)^3，所以 h = 1-∛(1-u)。
 * 3. 颜色以深祖母绿为主体、暖金为灯光，保留 HDR 高光，
 *    让灯带高光参与泛光，保留树身明暗层次。
 */

import { TAU } from "./gestureMath";

export const PARTICLE_COUNT = 45_000;

export const TREE = {
  /** 树底 y */
  BASE_Y: -2.2,
  /** 树高 */
  HEIGHT: 10.4,
  /** 树底半径 */
  BASE_RADIUS: 3.9,
  /** 树顶 y */
  TOP_Y: -2.2 + 10.4,
  /** 树身中心（相机 lookAt 参考） */
  CENTER_Y: 2.9,
};

export type TreeBuffers = {
  count: number;
  /** 树形坐标 */
  positions: Float32Array;
  /** 散落坐标 */
  chaos: Float32Array;
  /** 颜色（线性、已做过亮度预乘） */
  colors: Float32Array;
  /** 尺寸系数，shader 里再乘 uSize */
  sizes: Float32Array;
  /** 0 枝叶，1 螺旋灯带，2 树顶星 */
  layers: Float32Array;
  /** 闪烁相位 0..TAU */
  phases: Float32Array;
};

/** 确定性随机数发生器 */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* 调色板：数值经过预乘，暖金保留高亮，
   深祖母绿刻意低于阈值，只做体积感。 */
const GOLD = [1.28, 0.84, 0.24] as const;
const GOLD_BRIGHT = [1.72, 1.18, 0.44] as const;
const EMERALD = [0.12, 1.0, 0.62] as const;
const EMERALD_DEEP = [0.04, 0.34, 0.235] as const;
const IVORY = [1.62, 1.42, 1.02] as const;

function mix(
  a: readonly number[],
  b: readonly number[],
  t: number,
  out: [number, number, number],
) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

/**
 * @param count 粒子总数（默认 45,000）
 * @param seed  随机种子
 */
export function createTreeBuffers(
  count: number = PARTICLE_COUNT,
  seed = 20261225,
): TreeBuffers {
  const rand = mulberry32(seed);

  const positions = new Float32Array(count * 3);
  const chaos = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const layers = new Float32Array(count);
  const phases = new Float32Array(count);

  const color: [number, number, number] = [0, 0, 0];

  // 配额：顶部星芒 / 金色灯串 / 其余树身
  const TOPPER = Math.round(PARTICLE_COUNT * 0.016);
  const GARLAND = Math.round(PARTICLE_COUNT * 0.105);
  let garlandIndex = 0;

  for (let i = 0; i < count; i++) {
    const o = i * 3;
    let x = 0;
    let y = 0;
    let z = 0;
    let size = 0.8;

    if (i < TOPPER) {
      // 十条轮廓边均匀采样，少量内层星尘填充星面。
      layers[i] = 2;
      const edge = i % 10;
      const a = edge * Math.PI / 5;
      const b = a + Math.PI / 5;
      const r0 = edge % 2 ? 0.245 : 0.59;
      const r1 = edge % 2 ? 0.59 : 0.245;
      const t = rand();
      const radius = rand() < 0.55 ? 0.97 + rand() * 0.06 : Math.sqrt(rand());
      x = (Math.sin(a) * r0 * (1 - t) + Math.sin(b) * r1 * t) * radius;
      y = TREE.TOP_Y + 0.15 + (Math.cos(a) * r0 * (1 - t) + Math.cos(b) * r1 * t) * radius;
      z = (rand() - 0.5) * 0.08;
      mix(GOLD_BRIGHT, IVORY, rand(), color);
      size = 0.85 + rand() * 0.38;
    } else if (i < TOPPER + GARLAND) {
      layers[i] = 1;
      /* ---------------- 金色灯串：绕树螺旋 ---------------- */
      const t = garlandIndex++ / Math.max(1, GARLAND - 1);
      const gy = TREE.BASE_Y + 0.35 + t * (TREE.HEIGHT - 1.0);
      const hf = (gy - TREE.BASE_Y) / TREE.HEIGHT;
      const rMax = TREE.BASE_RADIUS * (1 - hf);
      const ang = t * TAU * 6.3 + 0.55;
      const r = rMax * (0.95 + rand() * 0.07) + 0.02;
      x = Math.cos(ang) * r;
      y = gy + (rand() - 0.5) * 0.075;
      z = Math.sin(ang) * r;
      mix(GOLD, GOLD_BRIGHT, rand() * 0.85, color);
      size = 1.1 + rand() * 0.55;
    } else {
      /* ---------------- 树身：圆锥体积内采样 ---------------- */
      const hf = 1 - Math.cbrt(1 - rand()); // 越靠底部越密
      const yBase = TREE.BASE_Y + hf * TREE.HEIGHT;
      const rMax = TREE.BASE_RADIUS * (1 - hf);
      // 轻微分层褶皱，让锥面有"枝层"的呼吸感
      const frill = 1 + 0.045 * Math.sin(hf * Math.PI * 9.0);
      const shell = 0.4 + 0.6 * Math.pow(rand(), 0.42); // 偏向外表面
      const r = rMax * shell * frill;
      const ang = rand() * TAU;
      x = Math.cos(ang) * r;
      y = yBase + (rand() - 0.5) * 0.14;
      z = Math.sin(ang) * r;

      const roll = rand();
      if (roll < 0.06) {
        /* 稀疏的白色高光颗粒（像雪/冰晶反光） */
        mix(IVORY, GOLD_BRIGHT, rand() * 0.5, color);
        size = 1.15 + rand() * 0.7;
      } else if (roll < 0.33) {
        /* 暖金灯点：越多越高 */
        const goldish = rand() < 0.25 + hf * 0.35 ? 1 : 0.55;
        mix(GOLD, GOLD_BRIGHT, rand() * goldish, color);
        size = 0.85 + rand() * 0.5;
      } else {
        /* 祖母绿枝叶：大部分是深色，只有少量亮绿吃 Bloom */
        const bright = Math.pow(rand(), 2.6); // 偏向 0 → 深绿为主
        mix(EMERALD_DEEP, EMERALD, bright, color);
        size = 0.55 + rand() * 0.42;
      }
    }

    positions[o] = x;
    positions[o + 1] = y;
    positions[o + 2] = z;

    /* chaos：以树心为球心的球壳，半径 8~14，纵向略压扁。
       偏向外壳采样 → 散开后是清晰可辨的星云轮廓，而不是一团乱麻 */
    const u = rand() * 2 - 1;
    const phiC = rand() * TAU;
    const rad = 8 + Math.pow(rand(), 0.55) * 6;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    chaos[o] = Math.cos(phiC) * s * rad;
    chaos[o + 1] = TREE.CENTER_Y + u * rad * 0.8;
    chaos[o + 2] = Math.sin(phiC) * s * rad;

    colors[o] = color[0];
    colors[o + 1] = color[1];
    colors[o + 2] = color[2];

    sizes[i] = size;
    phases[i] = rand() * TAU;
  }

  return { count, positions, chaos, colors, sizes, layers, phases };
}
