"use client";

/**
 * useHandGestures.ts
 * ------------------------------------------------------------------
 * MediaPipe HandLandmarker 推理引擎 + 三路手势通道。
 *
 * 关键约束（务必保留）：
 * 1. @mediapipe/tasks-vision 只在客户端动态 import，WASM 走 CDN，
 *    绝不进入 Serverless 打包体积（否则 Vercel 50MB 限制会炸）。
 * 2. 推理循环是独立的 requestAnimationFrame + 时间节流（~16fps），
 *    与 R3F 的 useFrame 完全分离；渲染循环只读 ref，不做推理。
 * 3. 三路通道全部写进"ref 语义"的 bus：不 setState，不触发重渲染。
 *
 *   pinchRef        { active, strength }   捏合 → 粒子聚散 / 画廊模式
 *   aimRef          { x, y }               食指指尖 NDC → 卡片瞄准
 */

import { useCallback, useEffect, useRef } from "react";
import {
  clamp,
  createPinchDetector,
  distance2D,
  pinchStrength,
} from "@/lib/gestureMath";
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

/** landmark 索引 */
const THUMB_TIP = 4;
const INDEX_TIP = 8;

const HIDDEN_VIDEO_STYLE =
  "position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;";

export type HandStatus = "idle" | "loading" | "running" | "denied" | "error";

export type Landmark = { x: number; y: number; z: number };

export type PinchChannel = { active: boolean; strength: number };
export type AimChannel = { x: number; y: number };

/**
 * 手势总线：一个稳定的可变对象，充当"跨组件 ref"。
 * - useHandGestures 写入手势通道
 * - PhotoCards 写入 aimHit / focusActive
 * - SceneMotion 写入 rotation / scatter / uDim
 * - 渲染组件每帧只读，不 setState
 */
export type GestureBus = {
  /** 通道 1：捏合（聚散 / 画廊） */
  pinchRef: { current: PinchChannel };
  /** 通道 2：食指指尖 NDC，仅用于瞄准 */
  aimRef: { current: AimChannel };
  handPresentRef: { current: boolean };

  /** 最近一次检测到手的时间戳，用于 IDLE / 退出聚焦判定 */
  lastSeenAt: number;
  pinchDistance: number;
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
    pinchRef: { current: { active: false, strength: 0 } },
    aimRef: { current: { x: 0, y: 0 } },
    handPresentRef: { current: false },

    lastSeenAt: 0,
    pinchDistance: 1,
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

  const detectorRef = useRef(createPinchDetector());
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
    bus.pinchRef.current.active = false;
    bus.pinchRef.current.strength = 0;
    bus.handPresentRef.current = false;
    bus.landmarks = null;
    bus.pinchDistance = 1;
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
    if (!hand) {
      bus.handPresentRef.current = false;
      bus.landmarks = null;
      bus.pinchRef.current.active = false;
      bus.pinchRef.current.strength = 0;
      detectorRef.current.reset();
      return;
    }

    /* ---------------- 通道 1：捏合（landmark 4 ↔ 8） ---------------- */
    const tip = hand[INDEX_TIP];
    const thumb = hand[THUMB_TIP];
    const pinchDistance = distance2D(tip, thumb);
    const active = detectorRef.current.update(pinchDistance);

    bus.landmarks = hand.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    bus.pinchDistance = pinchDistance;
    bus.pinchRef.current.active = active;
    bus.pinchRef.current.strength = pinchStrength(pinchDistance);
    bus.handPresentRef.current = true;
    bus.lastSeenAt = now;

    /* ---------------- 通道 2：食指指尖 NDC（仅瞄准） -------------- */
    bus.aimRef.current.x = clamp(tip.x * 2 - 1, -1.5, 1.5);
    bus.aimRef.current.y = clamp(-(tip.y * 2 - 1), -1.5, 1.5);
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

  return {
    pinchRef: bus.pinchRef,
    aimRef: bus.aimRef,
    handPresentRef: bus.handPresentRef,
    start,
    stop,
    parkVideo,
  };
}
