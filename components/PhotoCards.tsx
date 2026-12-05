"use client";

/**
 * PhotoCards.tsx
 * ------------------------------------------------------------------
 * 照片卡片：环绕模式 ↔ 画廊模式，两套坐标由同一个 useFrame 统一插值。
 *
 * 手势（五指姿态，见 lib/fingerPose.ts）：
 * - 张掌 OPEN：环绕布局（IDLE），照片绕树分布
 * - 握拳 FIST：画廊布局（GALLERY），照片落到正对相机的水平线上轮播
 * - 仅食指 POINT：瞄准（AIM），指尖落在卡片投影矩形内并驻留 700ms → 聚焦
 * - 聚焦期间张掌 / 握拳都会退出（回树 / 回画廊），手离开 1.5s 也退出
 *
 * - 环绕（OPEN / IDLE / AIM）：位置 = baseAngle + sceneRotationY，半径随高度变化；
 *   超过 8 张自动分上下两圈错开。
 * - 画廊（FIST）：所有卡片落到正对相机的同一水平线（z=12, y=3），
 *   x 由 marquee 决定，无缝循环 + 边缘羽化，不复制克隆。
 * - 朝向永远是 billboard：quaternion.copy(camera.quaternion)。
 * - 聚焦（FOCUSED）：放大到相机前方，其余压暗，粒子树降亮。
 *
 * 唯一允许的 setState 是聚焦切换那一瞬间；动画全部走材质的 opacity 与对象的
 * position/scale，不新建材质对象、不重建纹理。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { TAU, clamp, damp, lerp } from "@/lib/gestureMath";
import {
  AIM_DEPTH_TIE,
  AIM_DWELL_MS,
  AIM_HIT_PADDING,
  CARD_H,
  CARD_W,
  CARD_Y_MAX,
  CARD_Y_MIN,
  DIM_OPACITY,
  FOCUS_DISTANCE,
  FOCUS_LOST_MS,
  FOCUS_SCALE_MAX,
  GALLERY_FEATHER_MIN,
  GALLERY_FEATHER_START,
  GALLERY_MIN_SPAN_RATIO,
  GALLERY_SPACING_RATIO,
  LAMBDA_SPEED,
  GALLERY_Y,
  GALLERY_Z,
  LAMBDA_CARD,
  LAMBDA_GALLERY,
  getGallerySpeedTarget,
  TWO_RING_THRESHOLD,
  ringRadiusForY,
} from "@/lib/constants";
import { composePhotoTexture, textureSizeFor } from "@/lib/composePhotoTexture";
import { isGalleryEntry, type GestureState } from "@/lib/gestureStateMachine";
import type { GestureBus } from "@/hooks/useHandGestures";

/** 浮动：幅度 0.15 / 周期 3s */
const FLOAT_AMP = 0.15;
const FLOAT_PERIOD = 3;
const MAX_CARDS = 64;

export type CardLayout = { baseAngle: number; y: number; radius: number };

/**
 * 环绕布局：
 * - 单圈：高度铺满 [-1.5, 4.5]，角度均分。
 * - 双圈（>8 张）：上下两层各占一半高度，第二层偏半格角度，交错开来。
 */
export function buildLayout(total: number): CardLayout[] {
  if (total <= 0) return [];
  const rings = total > TWO_RING_THRESHOLD ? 2 : 1;
  const perRing = Array.from({ length: rings }, (_, r) =>
    Math.max(1, Math.ceil((total - r) / rings)),
  );

  return Array.from({ length: total }, (_, i) => {
    const ring = rings > 1 ? i % rings : 0;
    const idx = Math.floor(i / rings);
    const count = perRing[ring];
    const angle = (idx / count) * TAU + (ring === 1 ? Math.PI / count : 0);

    const low = ring === 0 ? CARD_Y_MIN : 1.3;
    const high = ring === 0 ? (rings === 1 ? CARD_Y_MAX : 1.2) : CARD_Y_MAX;
    const t = count > 1 ? idx / (count - 1) : 0.5;
    const y = low + t * (high - low);

    return { baseAngle: angle, y, radius: ringRadiusForY(y) };
  });
}

/** 正模（永远落在 [0, m)） */
const mod = (v: number, m: number) => ((v % m) + m) % m;

/* ------------------------------------------------------------------ */
/* 纹理：图片加载后预合成一次，卸载时 dispose                          */
/* ------------------------------------------------------------------ */
function useComposedTexture(
  url: string,
  width: number,
  height: number,
  anisotropy: number,
) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: THREE.CanvasTexture | null = null;

    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      created = composePhotoTexture(img, { width, height, anisotropy });
      setTexture(created);
    };
    img.src = url;

    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, [url, width, height, anisotropy]);

  return texture;
}

/* ------------------------------------------------------------------ */
/* 单张卡片                                                            */
/* ------------------------------------------------------------------ */
function Photo({
  url,
  width,
  height,
  anisotropy,
}: {
  url: string;
  width: number;
  height: number;
  anisotropy: number;
}) {
  const texture = useComposedTexture(url, width, height, anisotropy);

  return (
    <mesh>
      <planeGeometry args={[CARD_W, CARD_H]} />
      <meshBasicMaterial
        map={texture ?? undefined}
        color={texture ? "#ffffff" : "#e8e2d2"}
        side={THREE.DoubleSide}
        transparent
        opacity={1}
        toneMapped={false}
      />
    </mesh>
  );
}

/* ------------------------------------------------------------------ */
/* 卡片组                                                              */
/* ------------------------------------------------------------------ */

type CardAnim = { focus: number; opacity: number; glow: number; applied: number };

type Props = { urls: string[]; bus: GestureBus };

export default function PhotoCards({ urls, bus }: Props) {
  const total = urls.length;
  const layout = useMemo(() => buildLayout(total), [total]);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);

  const anisotropy = useMemo(() => {
    const max = gl.capabilities?.getMaxAnisotropy?.() ?? 4;
    return Math.min(max, 8);
  }, [gl]);

  const texSize = useMemo(() => textureSizeFor(total), [total]);
  const spacing = CARD_W * GALLERY_SPACING_RATIO;

  /**
   * 唯一允许的低频 state：进入 / 退出聚焦各触发一次。
   * 位置、缩放、透明度全部由 useFrame 直接改对象，不依赖这个值。
   */
  const [, setFocusedId] = useState<string | null>(null);
  const focusedRef = useRef<string | null>(null);

  const groups = useRef<Array<THREE.Group | null>>([]);
  const outlineMats = useRef<Array<THREE.MeshBasicMaterial | null>>([]);
  const anims = useRef<Array<CardAnim>>([]);

  /** 环绕 ↔ 画廊的形态混合，0 = 全部在环上，1 = 全部在画廊 */
  const galleryBlend = useRef(0);
  /** 画廊滚动的逻辑偏移（单位）：进入画廊的边沿会被重置为 0 */
  const galleryOffset = useRef(0);
  /** 渲染用的偏移：阻尼跟随逻辑偏移，重置时平滑回卷而不是瞬移 */
  const galleryOffsetView = useRef(0);
  /** 上一帧的状态，用于识别 GALLERY 进入边沿 */
  const prevState = useRef<GestureState>(bus.gestureState);
  /** 当前画廊滚动速度：随图片数量自适应，λ=1.5 平滑过渡 */
  const gallerySpeedRef = useRef(0);

  const dwell = useRef<{ id: string | null; since: number }>({ id: null, since: 0 });
  /**
   * 超时退出聚焦后，食指必须"离开那张照片"才允许再次聚焦。
   * 手势消失期间不解除（否则手一抬走保护就失效），所以只记离开的目标 id。
   */
  const needsAimRelease = useRef(false);
  const releaseFromRef = useRef<string | null>(null);

  const tmp = useMemo(() => new THREE.Vector3(), []);
  const focusPos = useMemo(() => new THREE.Vector3(), []);
  const forward = useMemo(() => new THREE.Vector3(), []);
  const galleryCentre = useMemo(() => new THREE.Vector3(0, GALLERY_Y, GALLERY_Z), []);
  /** 每帧算出的"布局坐标"，避免在循环里分配对象 */
  const buf = useMemo(
    () => ({
      x: new Float32Array(MAX_CARDS),
      y: new Float32Array(MAX_CARDS),
      z: new Float32Array(MAX_CARDS),
      feather: new Float32Array(MAX_CARDS),
    }),
    [],
  );

  useEffect(() => {
    anims.current = Array.from({ length: total }, (_, i) =>
      anims.current[i] ?? { focus: 0, opacity: 1, glow: 0, applied: -1 },
    );
    groups.current.length = total;
    outlineMats.current.length = total;
  }, [total]);

  // 卡片被移除 / 换图时，若正在聚焦则退出
  useEffect(() => {
    if (focusedRef.current && !urls.includes(focusedRef.current)) {
      focusedRef.current = null;
      bus.focusActive = false;
      setFocusedId(null);
    }
  }, [urls, bus]);

  const enterFocus = useCallback(
    (id: string) => {
      if (focusedRef.current === id) return;
      focusedRef.current = id;
      dwell.current = { id: null, since: 0 };
      // 已经聚焦了，就不再需要"必须先离开"的保护
      needsAimRelease.current = false;
      releaseFromRef.current = null;
      bus.focusActive = true;
      setFocusedId(id); // 只在切换瞬间 setState
    },
    [bus],
  );

  const exitFocus = useCallback(() => {
    if (!focusedRef.current) return;
    focusedRef.current = null;
    bus.focusActive = false;
    dwell.current = { id: null, since: 0 };
    setFocusedId(null);
  }, [bus]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (dt <= 0 || total === 0) return;
    const now = performance.now();
    const elapsed = state.clock.elapsedTime;

    const pose = bus.pose;
    const handPresent = bus.handPresentRef.current;
    const aim = bus.aimRef.current;
    const focusedNow = focusedRef.current;
    /** 握拳 = 画廊态；张掌（OPEN）与其余姿态都回环绕 */
    const galleryPose = pose === "FIST";
    /** 只有"仅食指伸直"的姿态参与瞄准，张掌 / 握拳都不会误触聚焦 */
    const pointing = pose === "POINT";

    /* ---------------- 退出聚焦：握拳 / 张掌 / 手离开 1.5s --------------
       姿态已经过 3 帧去抖（≈190ms），所以这几个出口都是"明确动作"，
       过渡帧（OTHER）不会把用户踢出聚焦。 */
    if (focusedNow) {
      if (pose === "OPEN" || pose === "FIST") {
        exitFocus();
      } else if (now - bus.lastSeenAt > FOCUS_LOST_MS) {
        exitFocus();
        // 仅"超时"这一条需要额外保护：手回来时如果还指着同一张，不允许立刻重新聚焦
        needsAimRelease.current = true;
        releaseFromRef.current = focusedNow;
      }
    }

    /* ---------------- 形态混合：环绕 ↔ 画廊（λ=5，约 0.6s） ------- */
    if (!focusedRef.current) {
      galleryBlend.current = damp(
        galleryBlend.current,
        galleryPose ? 1 : 0,
        LAMBDA_GALLERY,
        dt,
      );
    }
    const gb = clamp(galleryBlend.current, 0, 1);

    /* ---------------- 画廊滚动：聚焦期间冻结 ---------------------- */
    // 速度随图片数量自适应（<2 张恒为 0），阻尼逼近目标，切数量不跳速
    gallerySpeedRef.current = damp(
      gallerySpeedRef.current,
      getGallerySpeedTarget(total),
      LAMBDA_SPEED,
      dt,
    );

    if (galleryPose && !focusedRef.current) {
      if (total >= 2) {
        galleryOffset.current -= gallerySpeedRef.current * dt; // 从右向左
      } else {
        // 单张：固定在画廊平面中心，不参与循环滚动
        galleryOffset.current = damp(galleryOffset.current, 0, LAMBDA_GALLERY, dt);
      }
    }

    /* ---------------- 画廊尺寸：间距 / 总宽 / 可见宽 ---------------- */
    // 竖屏收窄时整体缩小卡片与环绕半径，避免整圈照片飞出画外
    const aspect = (camera as THREE.PerspectiveCamera).aspect || 1;
    const layoutScale = clamp(aspect / 1.45, 0.5, 1);
    const scaledSpacing = spacing * layoutScale;
    /** 透视投影的纵向半视场正切：世界尺寸 ↔ NDC 尺寸的换算因子 */
    const tanHalfFov = Math.tan(
      (((camera as THREE.PerspectiveCamera).fov ?? 50) * Math.PI) / 360,
    );

    const camDist = Math.max(1, camera.position.distanceTo(galleryCentre));
    const visH = 2 * tanHalfFov * camDist;
    const visW = visH * aspect;
    const totalWidth = Math.max(total * scaledSpacing, visW * GALLERY_MIN_SPAN_RATIO);
    const halfWidth = totalWidth / 2;

    /* ---------------- 进入 GALLERY 的边沿：重置到初始排列 -------------- */
    // 只在"非 GALLERY → GALLERY"这一帧做一次（含 FOCUSED 退出回画廊的路径），
    // 画廊持续期间绝不每帧重置。
    if (isGalleryEntry(prevState.current, bus.gestureState)) {
      // 先把偏移折叠到 ±半个周期：与当前画面完全等价（mod 同余），
      // 这样即使已经滚了很久，回卷也只是一次短距离滑动。
      const folded = mod(galleryOffset.current + halfWidth, totalWidth) - halfWidth;
      galleryOffsetView.current = folded;
      galleryOffset.current = 0;
    }
    prevState.current = bus.gestureState;

    // 渲染偏移 = 逻辑偏移的阻尼跟随（λ≈6，约 0.5s 到位）
    galleryOffsetView.current = damp(
      galleryOffsetView.current,
      galleryOffset.current,
      6,
      dt,
    );

    /* ---------------- 聚焦位姿 ---------------- */
    camera.getWorldDirection(forward);
    focusPos.copy(camera.position).addScaledVector(forward, FOCUS_DISTANCE);
    const focusScale = Math.min(
      FOCUS_SCALE_MAX,
      (visH * 0.82) / CARD_H,
      (visW * 0.82) / CARD_W,
    );

    /* ---------------- 第一遍：布局坐标 + 瞄准候选 ---------------- */
    // 用退出聚焦之后的实时状态（focusedRef）而不是帧首快照：否则"退出那一帧"
    // 仍会被当成聚焦中，扫描不到候选，needsAimRelease 的保护当场失效。
    const scanning = !focusedRef.current && handPresent && pointing;
    /** 命中候选里"离相机最近"的那张（深度），不是离指尖最近的那张 */
    let bestId: string | null = null;
    let bestDepth = Infinity;
    let bestDist = Infinity;

    for (let i = 0; i < total; i++) {
      const l = layout[i];
      if (!l) continue;

      // 环绕位
      const angle = l.baseAngle + bus.sceneRotationY;
      const floatY = Math.sin((elapsed * TAU) / FLOAT_PERIOD + i * 1.9) * FLOAT_AMP;
      const radius = l.radius * layoutScale;
      const ox = Math.sin(angle) * radius;
      const oz = Math.cos(angle) * radius;
      const oy = l.y + floatY;

      // 画廊位（marquee 无缝循环）
      const gx =
        mod(i * scaledSpacing + galleryOffsetView.current + halfWidth, totalWidth) -
        halfWidth;

      const x = lerp(ox, gx, gb);
      const y = lerp(oy, GALLERY_Y, gb);
      const z = lerp(oz, GALLERY_Z, gb);
      buf.x[i] = x;
      buf.y[i] = y;
      buf.z[i] = z;

      // 投影：瞄准判定 + 边缘羽化都用这一份 NDC
      // 深度必须在 project 之前取：project 会就地覆盖掉世界坐标
      const rx = x - camera.position.x;
      const ry = y - camera.position.y;
      const rz = z - camera.position.z;
      /** 与相机的欧氏距离：用于"最前方"排序（卡片尺寸一致，等价于投影大小） */
      const camDepth = Math.hypot(rx, ry, rz);
      /** 沿视线的深度（相机前为正）：换算投影尺度用它，而不是欧氏距离 */
      const viewDepth = rx * forward.x + ry * forward.y + rz * forward.z;
      tmp.set(x, y, z).project(camera);

      if (scanning && viewDepth > 0.01) {
        // billboard 卡片的投影必然是屏幕轴对齐矩形 → 用半宽/半高做精确命中，
        // 而不是一个固定的 NDC 半径（那会让近处大卡"一点就中"、远处小卡"怎么指都不中"）。
        const ndcHalfW =
          (CARD_W * layoutScale * 0.5 * AIM_HIT_PADDING) /
          (viewDepth * tanHalfFov * aspect);
        const ndcHalfH =
          (CARD_H * layoutScale * 0.5 * AIM_HIT_PADDING) /
          (viewDepth * tanHalfFov);

        const offX = Math.abs(aim.x - tmp.x);
        const offY = Math.abs(aim.y - tmp.y);
        if (offX <= ndcHalfW && offY <= ndcHalfH) {
          const dist = Math.hypot(offX, offY);
          // 多个候选重叠（前后排卡片投影相交）时取离相机最近的，
          // 即"视觉上没被遮住的那张"；深度接近同一层则回退到离指尖最近。
          const tie = bestId !== null && Math.abs(camDepth - bestDepth) <= AIM_DEPTH_TIE;
          if (bestId === null || camDepth < bestDepth - AIM_DEPTH_TIE || (tie && dist < bestDist)) {
            bestDepth = camDepth;
            bestDist = dist;
            bestId = urls[i];
          }
        }
      }
      // 屏幕外侧 15%（|ndc.x| 0.7→1.0）线性淡出到 0.15
      const ax = Math.abs(tmp.x);
      const feather =
        ax <= GALLERY_FEATHER_START
          ? 1
          : Math.max(
              GALLERY_FEATHER_MIN,
              1 -
                ((ax - GALLERY_FEATHER_START) / (1 - GALLERY_FEATHER_START)) *
                  (1 - GALLERY_FEATHER_MIN),
            );
      buf.feather[i] = feather;
    }

    /* ---------------- 驻留计时 → 进入聚焦 ---------------- */
    // "必须先离开那张照片"的保护：只认三种解除方式 ——
    //   1) 姿态明确切到张掌 / 握拳（用户主动换了动作）
    //   2) 手在、仍是指向姿态、且已经不再指同一张
    // 手势消失期间不解除（否则手一抬走保护就失效），所以这里用实时状态而不是帧首快照。
    if (
      needsAimRelease.current &&
      (pose === "OPEN" ||
        pose === "FIST" ||
        (handPresent && pointing && bestId !== releaseFromRef.current))
    ) {
      needsAimRelease.current = false;
      releaseFromRef.current = null;
    }
    const canAim = scanning && !needsAimRelease.current;

    if (bestId && canAim) {
      if (dwell.current.id !== bestId) dwell.current = { id: bestId, since: now };
      else if (now - dwell.current.since >= AIM_DWELL_MS) enterFocus(bestId);
    } else {
      dwell.current = { id: null, since: 0 };
    }
    bus.aimHit = !!bestId && !focusedRef.current;

    /* ---------------- 第二遍：动画与材质 ---------------- */
    const anyFocused = !!focusedRef.current;

    for (let i = 0; i < total; i++) {
      const g = groups.current[i];
      if (!g) continue;

      const isFocused = focusedRef.current === urls[i];
      const a = (anims.current[i] ??= { focus: 0, opacity: 1, glow: 0, applied: -1 });

      a.focus = damp(a.focus, isFocused ? 1 : 0, LAMBDA_CARD, dt);
      a.glow = damp(a.glow, isFocused ? 1 : 0, LAMBDA_CARD, dt);

      // 透明度 = 聚焦压暗 × 画廊边缘羽化
      const feather = lerp(1, buf.feather[i] ?? 1, gb);
      const targetOpacity = (anyFocused ? (isFocused ? 1 : DIM_OPACITY) : 1) * feather;
      a.opacity = damp(a.opacity, targetOpacity, LAMBDA_CARD, dt);

      const f = clamp(a.focus, 0, 1);
      g.position.set(
        lerp(buf.x[i] ?? 0, focusPos.x, f),
        lerp(buf.y[i] ?? 0, focusPos.y, f),
        lerp(buf.z[i] ?? 0, focusPos.z, f),
      );
      g.scale.setScalar(lerp(layoutScale, focusScale, f));

      // billboard：正面永远朝向相机
      g.quaternion.copy(camera.quaternion);

      if (Math.abs(a.opacity - a.applied) > 0.002) {
        a.applied = a.opacity;
        g.traverse((obj) => {
          if (obj.userData?.noDim) return;
          const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
          if (mat && "opacity" in mat) mat.opacity = a.opacity;
        });
      }

      const edge = outlineMats.current[i];
      if (edge) edge.opacity = a.glow * 0.9;
    }
  });

  if (!total) return null;

  return (
    <group>
      {urls.map((url, i) => (
        <group
          key={url}
          ref={(el) => {
            groups.current[i] = el;
          }}
        >
          {/* 聚焦时的暖金描边：略大的平面藏在照片后面，只露出边缘 */}
          <mesh
            position={[0, 0, -0.02]}
            userData={{ noDim: true }}
            ref={(m) => {
              const mesh = m as THREE.Mesh | null;
              outlineMats.current[i] = mesh
                ? (mesh.material as THREE.MeshBasicMaterial)
                : null;
            }}
          >
            <planeGeometry args={[CARD_W * 1.035, CARD_H * 1.05]} />
            <meshBasicMaterial
              color="#F5C542"
              transparent
              opacity={0}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>

          <Photo
            url={url}
            width={texSize.width}
            height={texSize.height}
            anisotropy={anisotropy}
          />
        </group>
      ))}
    </group>
  );
}
