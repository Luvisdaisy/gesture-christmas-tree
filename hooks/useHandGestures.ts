"use client";

/**
 * useHandGestures.ts
 * ------------------------------------------------------------------
 * MediaPipe HandLandmarker 推理引擎 + 五指姿态通道。
 *
 * 关键约束（务必保留）：
 * 1. @mediapipe/tasks-vision 只在客户端动态 import，WASM 走 CDN，
 *    绝不进入 Serverless 打包体积（否则 Vercel 50MB 限制会炸）。
 * 2. 推理循环是独立的 requestAnimationFrame + 时间节流（~16fps），
 *    与 R3F 的 useFrame 完全分离；渲染循环只读 ref，不做推理。
 * 3. 通道全部写进"ref 语义"的 bus：不 setState，不触发重渲染。
 *
 *   poseRef   { pose, fingers, straightness }  五指姿态 → 树 / 画廊 / 瞄准
 *   aimRef    { x, y }                         食指指尖 NDC → 卡片瞄准
 */

import { useCallback, useEffect, useRef } from "react";
import { clamp } from "@/lib/gestureMath";
import {
  INDEX_TIP,
  createPoseDetector,
  palmSize,
  type FingerName,
  type FingerPhase,
  type HandPose,
} from "@/lib/fingerPose";
import { POSE } from "@/lib/constants";
import type { GestureState } from "@/lib/gestureStateMachine";

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 与 package.json 中 @mediapipe/tasks-vision 版本保持一致，CDN 才能命中 */
const MP_VERSION = "1.3.0";
const WASM_SOURCES = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`,
  "/wasm", // 可选：把 node_modules/@mediapipe/tasks-vision/wasm 复制到 public/wasm
];
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/** 推理节流：60ms ≈ 16fps，手势是低频信号，不需要跟随渲染帧率 */
const INFER_INTERVAL_MS = 60;
/** 摄像头分辨率：640×480 足够，降低推理负载 */
const VIDEO_W = 640;
const VIDEO_H = 480;

/** landmark 索引用 lib/fingerPose 里的常量（INDEX_TIP 等），这里不再重复定义 */

const HIDDEN_VIDEO_STYLE =
  "position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;";

export type HandStatus = "idle" | "loading" | "running" | "denied" | "error";

export type Landmark = { x: number; y: number; z: number };

/**
 * 瞄准通道：**屏幕空间 NDC**（-1 左/下，+1 右/上），已按前置摄像头做水平镜像。
 * 与 PhotoCards 里 `vector.project(camera)` 得到的 NDC 是同一个坐标系——
 * 也就是"用户在镜像预览里看到的方向"。
 */
export type AimChannel = { x: number; y: number };

/** 没有手 / 还没结论时的逐指占位值 */
const NO_PHASES: Record<FingerName, FingerPhase> = {
  thumb: "unknown",
  index: "unknown",
  middle: "unknown",
  ring: "unknown",
  pinky: "unknown",
};
const NO_STRAIGHTNESS: Record<FingerName, number> = {
  thumb: 0,
  index: 0,
  middle: 0,
  ring: 0,
  pinky: 0,
};

/**
 * 手势总线：一个稳定的可变对象，充当"跨组件 ref"。
 * - useHandGestures 写入姿态 / 瞄准通道
 * - PhotoCards 写入 aimHit / focusActive
 * - SceneMotion 写入 rotation / scatter / uDim
 * - 渲染组件每帧只读，不 setState
 */
export type GestureBus = {
  /** 通道 1：五指姿态（已去抖）→ 张掌=树 / 握拳=画廊 / 仅食指=瞄准 */
  pose: HandPose;
  /** 逐指状态（已去抖），HUD 与调试用 */
  fingerPhases: Record<FingerName, FingerPhase>;
  /** 逐指伸直度 0..1，阈值调参用 */
  fingerStraightness: Record<FingerName, number>;

  /** 通道 2：食指指尖 NDC，仅用于瞄准 */
  aimRef: { current: AimChannel };
  handPresentRef: { current: boolean };

  /** 最近一次检测到可信手的时间戳，用于 IDLE / 退出聚焦判定 */
  lastSeenAt: number;
  landmarks: Landmark[] | null;
  inferenceFps: number;

  status: HandStatus;
  message: string;
  videoEl: HTMLVideoElement | null;

  /* -------- 场景状态（渲染侧写、渲染侧读） -------- */
  /** 场景整体旋转角（rad） */
  sceneRotationY: number;
  /** 角速度（rad/s），带惯性衰减 */
  rotationVelocity: number;
  /** 散开程度 0..1（树 ↔ 星云） */
  scatterT: number;
  /** 粒子亮度乘子：聚焦时压到 0.45 做环境降噪 */
  uDim: number;
  /** 是否处于卡片聚焦（PhotoCards 写） */
  focusActive: boolean;
  /** 食指当前是否命中某张卡片（PhotoCards 写） */
  aimHit: boolean;
  /** 状态机当前状态（仅用于 HUD 展示与调试） */
  gestureState: GestureState;

  start: () => Promise<void>;
  stop: () => void;
  parkVideo: () => void;
};

export function createGestureBus(): GestureBus {
  return {
    pose: "NONE",
    fingerPhases: { ...NO_PHASES },
    fingerStraightness: { ...NO_STRAIGHTNESS },

    aimRef: { current: { x: 0, y: 0 } },
    handPresentRef: { current: false },

    lastSeenAt: 0,
    landmarks: null,
    inferenceFps: 0,

    status: "idle",
    message: "",
    videoEl: null,

    sceneRotationY: 0,
    rotationVelocity: 0,
    // 开场从"散开的星尘"聚合成树，作为入场动画
    scatterT: 1,
    uDim: 1,
    focusActive: false,
    aimHit: false,
    gestureState: "IDLE",

    start: async () => {},
    stop: () => {},
    parkVideo: () => {},
  };
}

/* ------------------------------------------------------------------ */
/* Hook                                                                */
/* ------------------------------------------------------------------ */

type HandLandmarker = import("@mediapipe/tasks-vision").HandLandmarker;

export function useHandGestures(bus: GestureBus) {
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const rafRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startingRef = useRef(false);
  const aliveRef = useRef(true);

  const detectorRef = useRef(createPoseDetector());
  const lastInferRef = useRef(0);
  const lastVideoTimeRef = useRef(-1);
  const fpsRef = useRef({ frames: 0, since: 0 });

  const parkVideo = useCallback(() => {
    const v = bus.videoEl;
    if (!v) return;
    v.style.cssText = HIDDEN_VIDEO_STYLE;
    if (v.parentElement !== document.body) document.body.appendChild(v);
  }, [bus]);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const resetGesture = useCallback(() => {
    bus.handPresentRef.current = false;
    bus.landmarks = null;
    bus.pose = "NONE";
    bus.fingerPhases = { ...NO_PHASES };
    bus.fingerStraightness = { ...NO_STRAIGHTNESS };
    detectorRef.current.reset();
  }, [bus]);

  const stop = useCallback(() => {
    stopLoop();
    resetGesture();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = bus.videoEl;
    if (v) {
      v.srcObject = null;
      v.remove();
    }
    bus.videoEl = null;
    bus.status = "idle";
    bus.message = "已关闭摄像头";
  }, [bus, resetGesture, stopLoop]);

  /** 建立 landmarker：WASM 源依次降级，GPU delegate 失败回退 CPU */
  const createLandmarker = useCallback(async () => {
    const vision = await import("@mediapipe/tasks-vision");
    let lastError: unknown = null;

    for (const wasmSource of WASM_SOURCES) {
      try {
        const fileset = await vision.FilesetResolver.forVisionTasks(wasmSource);
        for (const delegate of ["GPU", "CPU"] as const) {
          try {
            return await vision.HandLandmarker.createFromOptions(fileset, {
              baseOptions: {
                modelAssetPath: MODEL_URL,
                delegate,
              },
              runningMode: "VIDEO",
              numHands: 1,
              minHandDetectionConfidence: 0.5,
              minHandPresenceConfidence: 0.5,
              minTrackingConfidence: 0.5,
            });
          } catch (err) {
            lastError = err;
          }
        }
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError ?? new Error("HandLandmarker 初始化失败");
  }, []);

  /* ---------------------------- 推理循环 ---------------------------- */
  const tick = useCallback(() => {
    rafRef.current = requestAnimationFrame(tick);
    const now = performance.now();
    if (now - lastInferRef.current < INFER_INTERVAL_MS) return;

    const landmarker = landmarkerRef.current;
    const video = bus.videoEl;
    if (!landmarker || !video || video.readyState < 2) return;
    // 同一帧不重复推理
    if (video.currentTime === lastVideoTimeRef.current) return;
    lastVideoTimeRef.current = video.currentTime;
    lastInferRef.current = now;

    let result: import("@mediapipe/tasks-vision").HandLandmarkerResult;
    try {
      result = landmarker.detectForVideo(video, now);
    } catch {
      return;
    }

    // 推理帧率统计
    const f = fpsRef.current;
    f.frames += 1;
    if (!f.since) f.since = now;
    else if (now - f.since >= 1000) {
      bus.inferenceFps = Math.round((f.frames * 1000) / (now - f.since));
      f.frames = 0;
      f.since = now;
    }

    const hand = result.landmarks?.[0];
    const world = result.worldLandmarks?.[0];
    // 新版字段是 handedness，旧版是 handednesses；两个都兜一下，拿不到就当 1（放行）
    const score =
      result.handedness?.[0]?.[0]?.score ?? result.handednesses?.[0]?.[0]?.score ?? 1;

    /* ---------------- 可信度门控：低置信 / 手太小 → 当作没手 ----------------
       手性置信度低（半出画、运动模糊）或手掌归一化尺寸过小（离镜头太远）时，
       关键点会抖成"随机姿势"，宁可走丢手宽限，也不让它在树 / 画廊之间乱切。 */
    const trusted =
      !!hand && score >= POSE.MIN_HAND_SCORE && palmSize(hand) >= POSE.MIN_PALM_SIZE;

    /* ---------------- 通道 1：五指姿态 ---------------- */
    // 优先用 worldLandmarks（米制 3D）：手指指向相机时不会被透视前缩误判成弯曲
    const geometry = trusted ? (world && world.length >= 21 ? world : hand) : null;
    const frame = detectorRef.current.update(geometry);
    bus.pose = frame.pose;
    bus.fingerPhases = frame.fingers;
    bus.fingerStraightness = frame.straightness;
    bus.handPresentRef.current = trusted;

    if (!hand) {
      bus.landmarks = null;
      return;
    }

    // 骨架预览始终跟随真实检测结果（低置信也画，方便用户调整手的位置）
    bus.landmarks = hand.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    if (!trusted) return;

    bus.lastSeenAt = now;

    /* ---------------- 通道 2：食指指尖 NDC（仅瞄准） ---------------- */
    // 必须用归一化图像坐标（worldLandmarks 是米制，不能投到屏幕）。
    //
    // 水平方向要镜像：前置摄像头拍的是"别人看你"的画面，你的右手落在图像左侧；
    // 而预览窗是 scaleX(-1) 镜像的（骨架也用 (1 - x) 对齐），用户的心理模型是照镜子。
    // 若直接用 tip.x，就会"手往右、瞄准点往左"。竖直方向本来就是"上为正"，无需翻转。
    const tip = hand[INDEX_TIP];
    bus.aimRef.current.x = clamp(1 - tip.x * 2, -1.5, 1.5);
    bus.aimRef.current.y = clamp(1 - tip.y * 2, -1.5, 1.5);
  }, [bus]);

  /* ------------------------------ start ----------------------------- */
  const start = useCallback(async () => {
    if (startingRef.current || bus.status === "running") return;
    startingRef.current = true;
    bus.status = "loading";
    bus.message = "正在请求摄像头…";

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("当前浏览器不支持摄像头访问");
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: VIDEO_W },
          height: { ideal: VIDEO_H },
          facingMode: "user",
          frameRate: { ideal: 30, max: 30 },
        },
      });
      if (!aliveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const video = document.createElement("video");
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "true");
      video.width = VIDEO_W;
      video.height = VIDEO_H;
      video.srcObject = stream;
      video.style.cssText = HIDDEN_VIDEO_STYLE;
      document.body.appendChild(video);
      bus.videoEl = video;

      await video.play().catch(() => {});

      bus.message = "正在加载手势模型…";
      const landmarker = await createLandmarker();
      if (!aliveRef.current) {
        landmarker.close();
        return;
      }
      landmarkerRef.current = landmarker;

      bus.status = "running";
      bus.message = "手势已就绪";
      stopLoop();
      lastInferRef.current = 0;
      lastVideoTimeRef.current = -1;
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      const name = (err as DOMException)?.name ?? "";
      const denied =
        name === "NotAllowedError" ||
        name === "PermissionDeniedError" ||
        name === "SecurityError";
      bus.status = denied ? "denied" : "error";
      bus.message = denied
        ? "摄像头权限被拒绝，可在地址栏重新允许后点击重试"
        : err instanceof Error
          ? err.message
          : "手势初始化失败";
      // 摄像头已拿到但模型失败：把轨道收掉，避免指示灯常亮
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (bus.videoEl) {
        bus.videoEl.remove();
        bus.videoEl = null;
      }
    } finally {
      startingRef.current = false;
    }
  }, [bus, createLandmarker, stopLoop, tick]);

  /* --------------------------- 生命周期 ---------------------------- */
  useEffect(() => {
    bus.start = start;
    bus.stop = stop;
    bus.parkVideo = parkVideo;
  }, [bus, start, stop, parkVideo]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopLoop();
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      bus.videoEl?.remove();
      bus.videoEl = null;
    };
  }, [bus, stopLoop]);

  // 注意：pose / fingerPhases 是 bus 上的可变字段，组件要读实时值请直接读 bus，
  // 不要用这里返回的快照（它只在渲染那一刻有效）。
  return {
    aimRef: bus.aimRef,
    handPresentRef: bus.handPresentRef,
    start,
    stop,
    parkVideo,
  };
}
