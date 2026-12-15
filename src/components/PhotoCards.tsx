/**
 * PhotoCards.tsx
 * ------------------------------------------------------------------
 * 照片卡片：环绕模式 ↔ 画廊模式，两套坐标由同一个 useFrame 统一插值。
 *
 * 手势（五指姿态，见 lib/fingerPose.ts）：
 * - 张掌 OPEN：环绕布局（IDLE），照片绕树分布
 * - 握拳 FIST：画廊布局（GALLERY），照片落到正对相机的水平线上轮播
 * - 仅食指 POINT：环绕形态下聚焦"离屏幕最近"的那张照片，离开 POINT 立刻退出
 * - 门：只有环绕形态（galleryBlend < FOCUS_RING_MAX_BLEND）才触发聚焦，
 *   画廊态与形态过渡中都不抢焦点
 *
 * - 环绕（OPEN / IDLE / 未聚焦）：位置 = baseAngle + sceneRotationY，半径随高度变化；
 *   超过 8 张自动分上下两圈错开。
 * - 画廊（FIST）：所有卡片落到正对相机的同一水平线（z=12, y=3），
 *   x 由 marquee 决定，无缝循环 + 边缘羽化，不复制克隆。
 * - 朝向永远是 billboard：quaternion.copy(camera.quaternion)。
 * - 聚焦（FOCUSED）：放大到相机前方，其余压暗，粒子树降亮。
 *
 * 唯一允许的 setState 是聚焦切换那一瞬间；动画全部走材质的 opacity 与对象的
 * position/scale，不新建材质对象、不重建纹理。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { TAU, clamp, damp, lerp } from "@/lib/gestureMath";
import {
  CARD_H,
  CARD_W,
  CARD_Y_MAX,
  CARD_Y_MIN,
  DIM_OPACITY,
  FOCUS_DISTANCE,
  FOCUS_RING_MAX_BLEND,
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

type CardLayout = { baseAngle: number; y: number; radius: number };

/**
 * 环绕布局：
 * - 单圈：高度铺满 [-1.5, 4.5]，角度均分。
 * - 双圈（>8 张）：上下两层各占一半高度，第二层偏半格角度，交错开来。
 */
function buildLayout(total: number): CardLayout[] {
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
    <mesh visible={!!texture}>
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

type CardAnim = { focus: number; opacity: number; entry: number; applied: number };

type Props = { reduced: boolean; urls: string[]; bus: GestureBus };

export default function PhotoCards({ urls, bus, reduced }: Props) {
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
  const anims = useRef(new Map<string, CardAnim>());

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

  // 按 URL 延续动画，删除或追加时其余照片不会重新飞入。
  useLayoutEffect(() => {
    const next = new Map<string, CardAnim>();
    let added = 0;
    for (const url of urls) {
      next.set(url, anims.current.get(url) ?? {
        focus: 0, opacity: 1, entry: -0.095 * added++, applied: -1,
      });
    }
    anims.current = next;
    groups.current.length = total;
    outlineMats.current.length = total;
  }, [urls, total]);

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
      bus.focusActive = true;
      setFocusedId(id); // 只在切换瞬间 setState
    },
    [bus],
  );

  const exitFocus = useCallback(() => {
    if (!focusedRef.current) return;
    focusedRef.current = null;
    bus.focusActive = false;
    setFocusedId(null);
  }, [bus]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (dt <= 0 || total === 0) return;
    const elapsed = state.clock.elapsedTime;

    const pose = bus.pose;
    const focusedNow = focusedRef.current;
    /** 握拳 = 画廊态；张掌（OPEN）与其余姿态都回环绕 */
    const galleryPose = pose === "FIST";
    /** 只有"仅食指伸直"的姿态参与聚焦，张掌 / 握拳都不会误触 */
    const pointing = pose === "POINT";

    /* ---------------- 退出聚焦：姿态离开 POINT 就退回 ----------------
       pose 已经过逐指 2 帧 + 整体 2 帧去抖（≈190ms），丢手还走 HAND_LOST_FRAMES 宽限，
       所以单帧抖动不会闪退，不需要 1.5s 超时 + "必须离开目标才可再聚焦"那一套。 */
    if (focusedNow && !pointing) exitFocus();

    /* ---------------- 形态混合：环绕 ↔ 画廊（λ=5，约 0.6s） ------- */
    if (!focusedRef.current) {
      galleryBlend.current = reduced ? Number(galleryPose) : damp(
        galleryBlend.current,
        galleryPose ? 1 : 0,
        LAMBDA_GALLERY,
        dt,
      );
    }
    const gb = clamp(galleryBlend.current, 0, 1);

    /* ---------------- 聚焦门：只在环绕形态下生效 -------------------
       用实际形态 galleryBlend 而不是 pose 做门：POINT 刚出现时 pose 已经变了，
       但卡片可能还在从画廊飞回环上的途中（gb 0.6~0.9），这时聚焦会很跳。
       画廊态 / 过渡中都不抢焦点，等回到环上（gb < 阈值）再触发。 */
    const canFocusRing =
      pointing && !focusedRef.current && gb < FOCUS_RING_MAX_BLEND;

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
    // 聚焦平面和画廊平面在竖屏下相距较远，按实际聚焦深度限幅。
    const focusHeight = 2 * tanHalfFov * FOCUS_DISTANCE;
    // 上下各预留约 101px 给标题与缩略图。
    const focusFraction = clamp(1 - 202 / state.size.height, 0.56, 0.82);
    const focusScale = Math.min(
      FOCUS_SCALE_MAX,
      (focusHeight * focusFraction) / CARD_H,
      (focusHeight * aspect * 0.86) / CARD_W,
    );

    /* ---------------- 第一遍：布局坐标 + 最近照片候选 ---------------- */
    /** "离屏幕最近"的候选：到相机欧氏距离最小的那张（相机固定 (0,4,20)） */
    let nearestId: string | null = null;
    let nearestDist = Infinity;

    for (let i = 0; i < total; i++) {
      const l = layout[i];
      if (!l) continue;

      // 环绕位
      const angle = l.baseAngle + bus.sceneRotationY;
      const floatY = reduced ? 0 : Math.sin((elapsed * TAU) / FLOAT_PERIOD + i * 1.9) * FLOAT_AMP;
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

      // 投影：边缘羽化用这份 NDC
      // 深度必须在 project 之前取：project 会就地覆盖掉世界坐标
      const rx = x - camera.position.x;
      const ry = y - camera.position.y;
      const rz = z - camera.position.z;
      /** 与相机的欧氏距离：越小 = 离屏幕越近 */
      const camDepth = Math.hypot(rx, ry, rz);
      tmp.set(x, y, z).project(camera);

      // 只比距离，不做命中判定：POINT 不要求指哪打哪
      if (canFocusRing && camDepth < nearestDist) {
        nearestDist = camDepth;
        nearestId = urls[i];
      }
      // 前排靠近相机时，底部照片的投影会越过屏幕。只修正绘制位置，
      // 保持原始距离排序；进入画廊时解除限制，以保留两侧的轮播淡出。
      const halfH = tanHalfFov * Math.max(1, rx * forward.x + ry * forward.y + rz * forward.z);
      const halfW = halfH * aspect;
      const limitX = Math.max(0, halfW * 0.97 - CARD_W * layoutScale * 0.52);
      buf.x[i] = lerp(clamp(x, -limitX, limitX), x, gb);
      const bottom = -0.94 + (CARD_H * layoutScale * 0.54) / halfH;
      buf.y[i] += Math.max(0, bottom - tmp.y) * halfH * (1 - gb);
      // 屏幕外侧 15% 线性淡出。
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

    /* ---------------- 立刻聚焦最近的那张（无瞄准、无驻留） ---------------- */
    // 门已经在循环前判过：环绕形态 + POINT + 尚未聚焦。
    // 自转此时还在收敛（FOCUSED 目标速度为 0），选中的就是"此刻最靠前"的那张。
    if (canFocusRing && nearestId) enterFocus(nearestId);

    /* ---------------- 第二遍：动画与材质 ---------------- */
    const anyFocused = !!focusedRef.current;

    for (let i = 0; i < total; i++) {
      const g = groups.current[i];
      if (!g) continue;

      const isFocused = focusedRef.current === urls[i];
      const a = anims.current.get(urls[i]);
      if (!a) continue;
      a.focus = reduced ? Number(isFocused) : damp(a.focus, isFocused ? 1 : 0, LAMBDA_CARD, dt);
      a.entry = reduced || isFocused ? 1 : Math.min(1, a.entry + dt / 0.8);
      const t = Math.max(0, a.entry);
      const enter = 1 - (1 - t) ** 3;
      const fade = clamp(t * 3, 0, 1);
      g.visible = fade > 0;

      // 透明度 = 聚焦压暗 × 画廊边缘羽化
      const feather = lerp(1, buf.feather[i] ?? 1, gb);
      const targetOpacity = (anyFocused ? (isFocused ? 1 : DIM_OPACITY) : 1) * feather;
      a.opacity = damp(a.opacity, targetOpacity, LAMBDA_CARD, dt);

      // 弧形入场与画廊转场只影响绘制，聚焦候选仍按原布局计算。
      const f = THREE.MathUtils.smoothstep(a.focus, 0, 1);
      const arc = reduced ? 0 : 4 * gb * (1 - gb);
      const lift = (0.42 + 0.2 * (i % 3)) * arc;
      const center = Math.max(0, 1 - Math.abs(buf.x[i]) / scaledSpacing);
      g.position.set(
        lerp(buf.x[i] * enter, focusPos.x, f),
        lerp(lerp(-2.8, buf.y[i], enter) + Math.sin(t * Math.PI) * 1.3 + lift, focusPos.y, f),
        lerp(buf.z[i] * enter + arc * 0.7, focusPos.z, f),
      );
      const scale = layoutScale * (1 + 0.08 * gb * center);
      g.scale.setScalar(lerp(scale * (0.3 + 0.7 * enter), focusScale, f));

      g.quaternion.copy(camera.quaternion);
      if (!reduced) {
        g.rotateZ((1 - f) * (1 - gb) * (0.035 * Math.sin(i * 2.4 + 1) - 0.18 * (1 - enter)));
      }

      const opacity = a.opacity * fade;
      if (Math.abs(opacity - a.applied) > 0.002) {
        a.applied = opacity;
        g.traverse((obj) => {
          if (obj.userData?.noDim) return;
          const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
          if (mat && "opacity" in mat) mat.opacity = opacity;
        });
      }

      const edge = outlineMats.current[i];
      if (edge) edge.opacity = f * 0.65;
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
