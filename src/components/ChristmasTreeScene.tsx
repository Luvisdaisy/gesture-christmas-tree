/**
 * ChristmasTreeScene.tsx
 * ------------------------------------------------------------------
 * 场景装配层：
 * - <Canvas>（纯 CSR，DPR 桌面 [1,1.5] / 移动 [1,1]）
 * - 粒子树 + 照片卡片（不挂在树的旋转 group 里；billboard 朝相机）
 * - Bloom 后期 + 地面光晕
 * - SceneMotion：手势状态机 + 基线自转 + 散开程度 + 环境降噪 + Bloom 跟随
 * - 运行时 FPS 监测 → 单向降级（45k→30k→20k，Bloom 1.2→0.8→关）
 *
 * 所有逐帧数据都走 bus（可变 ref 对象），这里没有任何每帧 setState。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import type { BloomEffect } from "postprocessing";
import GestureOverlay from "./GestureOverlay";
import HandTracker from "./HandTracker";
import ParticleTree from "./ParticleTree";
import Snowfall from "./Snowfall";
import PhotoCards from "./PhotoCards";
import { LanguageProvider } from "@/i18n/LanguageProvider";
import { createGestureBus, type GestureBus } from "@/hooks/useHandGestures";
import { useImageUpload } from "@/hooks/useImageUpload";
import { damp } from "@/lib/gestureMath";
import {
  createSceneInput,
  type SceneInput,
  resolveGestureState,
  scatterTargetFor,
  spinTargetFor,
} from "@/lib/gestureStateMachine";
import { LAMBDA_SPEED, LAMBDA_SPIN, getSpinTarget } from "@/lib/constants";
import type { VideoPerformance } from "@/lib/beatmap";
import { TREE } from "@/lib/treeGeometry";

/** 三档画质：单向降级，不自动升回 */
const QUALITY_STEPS = [
  { count: 45_000, bloom: 1.2, dpr: 1.5, levels: 8 },
  { count: 30_000, bloom: 0.8, dpr: 1.25, levels: 5 },
  { count: 20_000, bloom: 0, dpr: 1, levels: 0 },
] as const;

/** 散开程度的时间常数 τ = 0.18s */
const SCATTER_LAMBDA = 1 / 0.18;
/** 环境降噪：聚焦时粒子亮度乘子 */
const DIM_FOCUSED = 0.45;

function isMobileEnv() {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const narrow = window.innerWidth < 820;
  return coarse || narrow;
}

/**
 * 撤掉 index.astro 里的静态加载屏。
 * 它是纯 HTML（首字节就有），这里只在 WebGL 真正出画之后淡出并移除，
 * 避免"JS 到了但还没画第一帧"那一下黑场。
 */
function dismissBootScreen() {
  const el = document.getElementById("boot-screen");
  if (!el) return;
  el.dataset.done = "true";
  window.setTimeout(() => el.remove(), 420);
}

/* ------------------------------------------------------------------ */
/* 相机：看向树身中部（竖屏自动后退，保证整棵树有留白）                 */
/* ------------------------------------------------------------------ */
function CameraRig({ filming }: { filming: boolean }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const z = !filming && aspect < 1 ? 20 * (1 + (1 - aspect) * 0.55) : 20;
    camera.position.set(0, 4, z);
    camera.lookAt(0, TREE.CENTER_Y, 0);
    camera.updateProjectionMatrix();
  }, [camera, size, filming]);

  return null;
}

/* ------------------------------------------------------------------ */
/* SceneMotion：手势状态机 → 旋转 / 散开 / 降噪 / Bloom                 */
/* 必须排在 ParticleTree、PhotoCards 之前，保证同帧数据先行更新        */
/* ------------------------------------------------------------------ */
function SceneMotion({
  bus,
  input,
  show,
  bloomRef,
  baseBloom,
  photoCount,
  reduced,
}: {
  bus: GestureBus;
  input: SceneInput;
  show: VideoPerformance | null;
  bloomRef: React.RefObject<BloomEffect | null>;
  baseBloom: number;
  photoCount: number;
  reduced: boolean;
}) {
  /** 当前自转速度：随图片数量自适应，λ=1.5 平滑过渡（约 2s 到位） */
  const spinSpeedRef = useRef(getSpinTarget(photoCount));

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    if (dt <= 0) return;
    const pose = input.update(bus.pose, photoCount, !!show);

    /* ---------------- 速度自适应：目标随图片数量线性变化，走阻尼 ----- */
    // photoCount 来自 props：图片增删时组件重渲染，这里的闭包自动拿到新值，
    // 不需要 setState，也不需要在每帧里读 React state。
    spinSpeedRef.current = damp(
      spinSpeedRef.current,
      getSpinTarget(photoCount),
      LAMBDA_SPEED,
      dt,
    );

    /* ---------------- 状态机（FOCUSED > GALLERY > IDLE） -------------- */
    const state = resolveGestureState({
      focusActive: bus.focusActive,
      pose,
      photoCount,
    });
    bus.gestureState = state;

    /* ---------------- 基线自转：目标速度由状态决定，λ≈3 阻尼约 1s ---- */
    const baseSpin = show?.spin ?? spinSpeedRef.current * bus.spinMultiplier;
    const targetSpin = reduced ? 0 : spinTargetFor(state, baseSpin);
    bus.rotationVelocity = damp(bus.rotationVelocity, targetSpin, LAMBDA_SPIN, dt);
    bus.sceneRotationY += bus.rotationVelocity * dt;

    /* ---------------- 散开程度：τ=0.18s 指数阻尼，禁止跳变 ---------- */
    // 聚焦时 scatterTargetFor 返回 null → 保持进入聚焦那一刻的散开程度
    const scatterTarget = scatterTargetFor(state, pose === "FIST");
    if (scatterTarget !== null) {
      // 竖屏编码时保留更多星尘在镜头内，避免无照片时散开后长时间近乎黑屏。
      const target = show ? scatterTarget * 0.46 : scatterTarget;
      bus.scatterT = reduced
        ? target
        : damp(bus.scatterT, target, SCATTER_LAMBDA, dt);
    }

    /* ---------------- 环境降噪：聚焦时把树压暗 ---------------------- */
    const brightness = show ? 1 + bus.scatterT : 1;
    bus.uDim = damp(bus.uDim, bus.focusActive ? DIM_FOCUSED : brightness, 6, dt);

    /* ---------------- Bloom 跟随散开增亮，聚焦时降 30% -------------- */
    const bloom = bloomRef.current;
    if (bloom && baseBloom > 0) {
      const focusBlend = Math.min(1, Math.max(0, (1 - bus.uDim) / (1 - DIM_FOCUSED)));
      bloom.intensity =
        baseBloom * (1 + 0.25 * bus.scatterT) * (1 - 0.3 * focusBlend);
    }
  });

  return null;
}

/* ------------------------------------------------------------------ */
/* 运行时 FPS 监测与降级                                               */
/* ------------------------------------------------------------------ */
function PerformanceGuard({
  level,
  onDegrade,
}: {
  level: number;
  onDegrade: () => void;
}) {
  const acc = useRef({ warm: 0, time: 0, frames: 0, cooldown: 0 });

  useFrame((_, rawDelta) => {
    // 标签页切回时 delta 会很大，钳住避免误判
    const dt = Math.min(rawDelta, 0.1);
    const a = acc.current;

    if (a.warm < 2) {
      a.warm += dt;
      return;
    }
    if (a.cooldown > 0) {
      a.cooldown -= dt;
      return;
    }

    a.time += dt;
    a.frames += 1;
    if (a.time < 2) return;

    const fps = a.frames / a.time;
    a.time = 0;
    a.frames = 0;

    const threshold = level === 0 ? 45 : 40;
    if (fps < threshold) {
      onDegrade();
      a.cooldown = 2.5;
    }
  });

  return null;
}

/* ------------------------------------------------------------------ */
/* 地面光晕（一张加色混合的渐变贴图，几乎零成本）                       */
/* ------------------------------------------------------------------ */
function GroundGlow() {
  const texture = useMemo(() => {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, "rgba(245,197,66,0.17)");
      g.addColorStop(0.3, "rgba(212,160,23,0.06)");
      g.addColorStop(0.62, "rgba(26,92,74,0.045)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);

  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, TREE.BASE_Y - 0.55, 0]}>
      <planeGeometry args={[26, 26]} />
      <meshBasicMaterial
        map={texture}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}

/* ------------------------------------------------------------------ */
/* 主场景                                                              */
/* ------------------------------------------------------------------ */
function Scene() {
  const bus = useMemo(() => createGestureBus(), []);
  const input = useMemo(createSceneInput, []);

  // 自动演出使用独立的姿态总线，已开启的手势推理仍只写原总线。
  const [show, setShow] = useState<VideoPerformance | null>(null);
  const sceneBus = show?.bus ?? bus;
  const filming = !!show;

  const [motion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  const [reduced, setReduced] = useState(motion.matches);
  useEffect(() => {
    const update = () => setReduced(motion.matches);
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, [motion]);

  const [mobile] = useState(isMobileEnv);
  /** ?lod=0|1|2 可锁定画质，便于验收 / 录屏 / 调试（锁定后不再自动降级） */
  const [pinned] = useState(() => {
    if (typeof window === "undefined") return null;
    const raw = new URLSearchParams(window.location.search).get("lod");
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(2, Math.floor(n))) : null;
  });
  const [quality, setQuality] = useState(pinned ?? (mobile ? 2 : 0));

  const step = QUALITY_STEPS[quality] ?? QUALITY_STEPS[0];
  const { cards, invalid, addFiles, removeCard, clear } = useImageUpload(mobile || quality === 2);

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const bloomRef = useRef<BloomEffect | null>(null);

  /* ---------------- 手势资源：不预热 ----------------
     11MB 的 wasm + 模型只在用户**主动**点"开启手势控制"/摄像头预览时才下载
     （见 useHandGestures 的 start()）。首屏偷偷预热等于给每个只看一眼的
     访客塞 11MB，流量和磁盘占用都不划算。 */
  const degrade = useCallback(() => {
    // 单向：只降不升，避免在阈值附近反复横跳
    setQuality((q) => Math.min(QUALITY_STEPS.length - 1, q + 1));
  }, []);

  /* ---------------- 鼠标 / 触摸拖拽（无摄像头时的备用输入） ---------------- */
  const drag = useRef({ active: false, x: 0, y: 0 });

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    drag.current = { active: true, x: e.clientX, y: e.clientY };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      /* 某些浏览器在指针已释放时会抛错，忽略即可 */
    }
  }, [bus]);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!drag.current.active) return;
      const dx = e.clientX - drag.current.x;
      drag.current.x = e.clientX;
      drag.current.y = e.clientY;

      const w = window.innerWidth || 1;
      // 直接加角度：不动 rotationVelocity，避免和基线自转的阻尼打架
      bus.sceneRotationY += (dx / w) * 2.4;
    },
    [bus],
  );

  const endDrag = useCallback(() => {
    drag.current.active = false;
  }, []);

  /* ---------------- 拖拽上传 ---------------- */
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
    },
    [addFiles],
  );

  return (
    <div
      className="stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <Canvas
        style={show ? { width: show.size.viewWidth, height: show.size.viewHeight, opacity: 0 } : undefined}
        dpr={show?.size.dpr ?? (mobile ? 1 : [1, step.dpr])}
        gl={{
          antialias: false,
          alpha: false,
          stencil: false,
          powerPreference: "high-performance",
          preserveDrawingBuffer: true,
        }}
        camera={{ position: [0, 4, 20], fov: 50, near: 0.1, far: 120 }}
        onCreated={({ gl }) => {
          rendererRef.current = gl;
          gl.setClearColor("#04070a", 1);
          // 连续两帧之后再撤加载屏：确保画面上真的有东西了
          requestAnimationFrame(() =>
            requestAnimationFrame(dismissBootScreen),
          );
        }}
      >
        <ColorBackground />
        <CameraRig filming={filming} />

        {/* 状态机与旋转积分必须先于渲染组件更新 */}
        <SceneMotion
          bus={sceneBus}
          input={input}
          show={show}
          bloomRef={bloomRef}
          baseBloom={step.bloom}
          photoCount={cards.length}
          reduced={reduced && !filming}
        />

        <Snowfall bus={sceneBus} reduced={reduced && !filming} />
        <ParticleTree bus={sceneBus} count={step.count} reduced={reduced && !filming} />

        <PhotoCards input={input} bus={sceneBus} cards={cards} reduced={reduced && !filming} />

        <GroundGlow />

        {step.bloom > 0 && (
          <EffectComposer multisampling={0}>
            <Bloom
              ref={bloomRef}
              intensity={step.bloom}
              // 只让 HDR 灯光和叠加后的粒子参与泛光，照片白色上限为 1。
              luminanceThreshold={1.01}
              luminanceSmoothing={0.16}
              mipmapBlur
              levels={step.levels}
              radius={0.72}
            />
          </EffectComposer>
        )}

        {!filming && pinned === null && quality < QUALITY_STEPS.length - 1 && (
          <PerformanceGuard level={quality} onDegrade={degrade} />
        )}
      </Canvas>

      {/* 纯 CSS 暗角，替代开销更高的雾 / 环境贴图 */}
      <div className="vignette" />
      <div className="vignette-dark" />

      <HandTracker bus={bus} />

      <GestureOverlay
        input={input}
        onPerformance={setShow}
        rendererRef={rendererRef}
        invalid={invalid}
        reduced={reduced}
        bus={bus}
        cards={cards}
        onFiles={addFiles}
        onRemoveCard={removeCard}
        onClearCards={clear}
      />
    </div>
  );
}

function ColorBackground() {
  return <color attach="background" args={["#04070a"]} />;
}

/**
 * 岛的唯一入口：语言上下文包住整个场景。
 *
 * Provider 只包在 Canvas 外层，语言切换时重渲染的只有 HUD 里的消费者
 * （GestureOverlay / BrandMark / LanguageSwitch），Canvas 子树的 element
 * 引用不变，不会重建任何 WebGL 对象。
 */
export default function ChristmasTreeScene() {
  return (
    <LanguageProvider>
      <Scene />
    </LanguageProvider>
  );
}
