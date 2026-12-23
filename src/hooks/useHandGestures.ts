/**
 * useHandGestures.ts
 * ------------------------------------------------------------------
 * MediaPipe HandLandmarker 推理引擎 + 五指姿态通道。
 *
 * 关键约束（务必保留）：
 * 1. @mediapipe/tasks-vision 只在客户端动态 import；WASM / 模型走 public/
 *    静态资源（同源，见 lib/gestureAssets），绝不进入 Serverless 打包体积
 *    （否则 Vercel 50MB 限制会炸）。CDN 只作兜底。
 * 2. 按视频新帧节流推理，优先使用 Worker，同时最多处理一帧，
 *    与 R3F 的 useFrame 完全分离；渲染循环只读 ref，不做推理。
 * 3. 通道全部写进"ref 语义"的 bus：不 setState，不触发重渲染。
 *
 *   pose      { pose, fingers }  五指姿态 → 树 / 画廊 / 聚焦
 *   （V5 起不再有瞄准通道：POINT 直接聚焦离屏幕最近的那张照片）
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageDescriptor } from "@/i18n/messages";
import {
  createPoseDetector,
  palmSize,
  type FingerName,
  type FingerPhase,
  type HandPose,
} from "@/lib/fingerPose";
import { DEFAULT_SPEEDS, POSE } from "@/lib/constants";
import { preloadGestureAssets } from "@/lib/gestureAssets";
import type { HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { createInference, mainInference, type Inference } from "@/lib/handInference";
import type { GestureState } from "@/lib/gestureStateMachine";

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 推理节流：60ms ≈ 16fps，手势是低频信号，不需要跟随渲染帧率 */
const INFER_INTERVAL_MS = 60;
/** 模型准备阶段的总超时：宁可报错让用户重试，也不无限挂着 */
const MODEL_TIMEOUT_MS = 60_000;
/** 摄像头分辨率：640×480 足够，降低推理负载 */
const VIDEO_W = 640;
const VIDEO_H = 480;

/** 内部错误标记：把"超时 / 模型不可用 / 没有摄像头 API"和普通异常分开，才能给用户说人话 */
class HandSetupError extends Error {
  constructor(readonly kind: "timeout" | "model" | "noCamera") {
    super(kind);
    this.name = "HandSetupError";
  }
}

/** 把底层各种奇形怪状的异常翻译成"文案键 + 参数"，真正显示时再按当前语言渲染 */
function describeHandError(err: unknown): MessageDescriptor {
  if (err instanceof DOMException && err.name === "TimeoutError") return { key: "hand.error.timeout" };
  if (err instanceof HandSetupError) {
    return {
      key:
        err.kind === "timeout"
          ? "hand.error.timeout"
          : err.kind === "noCamera"
            ? "hand.error.noCameraApi"
            : "hand.error.model",
    };
  }

  // MediaPipe 的 wasm loader 是用 <script> 拉的，加载失败会 reject 一个 Event
  // 而不是 Error（直接 String() 会得到 "[object Event]"），这里统一兜住。
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";

  if (!raw) return { key: "hand.error.network" };
  if (/fetch|network|failed to load|ERR_|404|40[13]|abort|event/i.test(raw)) {
    return { key: "hand.error.network" };
  }
  if (/wasm|webassembly|compile|aborted|memory/i.test(raw)) {
    return { key: "hand.error.unsupportedBrowser" };
  }
  // 兜底：原文照给，至少不会丢掉浏览器给出的有效信息
  return { key: "hand.error.unknown", params: { detail: raw } };
}

/** landmark 索引统一在 lib/fingerPose 里定义（FINGER_CHAINS / WRIST 等），这里不重复 */

const HIDDEN_VIDEO_STYLE =
  "position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;";

export type HandStatus = "idle" | "loading" | "running" | "denied" | "error";

export type Landmark = { x: number; y: number; z: number };

/** 没有手 / 还没结论时的逐指占位值 */
const NO_PHASES: Record<FingerName, FingerPhase> = {
  thumb: "unknown",
  index: "unknown",
  middle: "unknown",
  ring: "unknown",
  pinky: "unknown",
};

/**
 * 手势总线：一个稳定的可变对象，充当"跨组件 ref"。
 * - useHandGestures 写入姿态
 * - PhotoCards 写入 focusActive
 * - SceneMotion 写入 rotation / scatter / uDim
 * - 渲染组件每帧只读，不 setState
 */
export type GestureBus = {
  /** 五指姿态（已去抖）→ 张掌=树 / 握拳=画廊 / 仅食指=聚焦最近那张 */
  pose: HandPose;
  /** 逐指状态（已去抖），HUD 骨架用 */
  fingerPhases: Record<FingerName, FingerPhase>;

  handPresentRef: { current: boolean };

  landmarks: Landmark[] | null;
  drawPreview?: () => void;

  status: HandStatus;
  /** 当前提示：只存文案键（+ 参数），由 HUD 按当前语言渲染 —— 切语言时提示会同步变 */
  message: MessageDescriptor | null;
  /** 模型下载进度 0..1；null 表示没有可用的进度信息 */
  progress: number | null;
  videoEl: HTMLVideoElement | null;

  /** HUD 调节的速度倍率，独立于手势和照片数量。 */
  spinMultiplier: number;
  galleryMultiplier: number;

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

    handPresentRef: { current: false },

    landmarks: null,

    status: "idle",
    message: null,
    progress: null,
    videoEl: null,

    ...DEFAULT_SPEEDS,
    sceneRotationY: 0,
    rotationVelocity: 0,
    // 开场从"散开的星尘"聚合成树，作为入场动画
    scatterT: 1,
    uDim: 1,
    focusActive: false,
    gestureState: "IDLE",

    start: async () => {},
    stop: () => {},
    parkVideo: () => {},
  };
}

/* ------------------------------------------------------------------ */
/* Hook                                                                */
/* ------------------------------------------------------------------ */

// 下载和模型初始化分开计时。停止、超时或重试时取消旧会话。
async function initialize(controller: AbortController, bytes: Uint8Array, fallback = false) {
  const { signal } = controller;
  signal.throwIfAborted();
  const timer = window.setTimeout(() => controller.abort(new HandSetupError("timeout")), MODEL_TIMEOUT_MS);
  let cancel: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([
      fallback ? mainInference(signal, bytes) : createInference(signal, bytes),
      cancelled,
    ]);
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel!);
  }
}

export function useHandGestures(bus: GestureBus) {
  const session = useRef<AbortController | null>(null);
  const engine = useRef<Inference | null>(null);
  const cancelFrame = useRef<(() => void) | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [detector] = useState(createPoseDetector);

  const parkVideo = useCallback(() => {
    const v = bus.videoEl;
    if (!v) return;
    v.style.cssText = HIDDEN_VIDEO_STYLE;
    if (v.parentElement !== document.body) document.body.appendChild(v);
  }, [bus]);

  const resetGesture = useCallback(() => {
    bus.handPresentRef.current = false;
    bus.landmarks = null;
    bus.pose = "NONE";
    bus.fingerPhases = { ...NO_PHASES };
    detector.reset();
    bus.drawPreview?.();
  }, [bus, detector]);

  const stop = useCallback(() => {
    session.current?.abort();
    session.current = null;
    cancelFrame.current?.();
    cancelFrame.current = null;
    resetGesture();
    engine.current?.close();
    engine.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = bus.videoEl;
    if (v) {
      v.srcObject = null;
      v.remove();
    }
    bus.videoEl = null;
    bus.status = "idle";
    bus.progress = null;
    bus.message = { key: "hand.message.closed" };
  }, [bus, resetGesture]);

  const applyResult = useCallback((result: HandLandmarkerResult) => {
    const hand = result.landmarks?.[0];
    const world = result.worldLandmarks?.[0];
    const score = result.handedness?.[0]?.[0]?.score ?? 1;

    /* ---------------- 可信度门控：低置信 / 手太小 → 当作没手 ----------------
       手性置信度低（半出画、运动模糊）或手掌归一化尺寸过小（离镜头太远）时，
       关键点会抖成"随机姿势"，宁可走丢手宽限，也不让它在树 / 画廊之间乱切。 */
    const trusted =
      !!hand && score >= POSE.MIN_HAND_SCORE && palmSize(hand) >= POSE.MIN_PALM_SIZE;

    /* ---------------- 通道：五指姿态 ---------------- */
    // 优先用 worldLandmarks（米制 3D）：手指指向相机时不会被透视前缩误判成弯曲
    const geometry = trusted ? (world && world.length >= 21 ? world : hand) : null;
    const frame = detector.update(geometry);
    bus.pose = frame.pose;
    bus.fingerPhases = frame.fingers;
    bus.handPresentRef.current = trusted;

    // 无手时只清一次画布。低置信的关键点仍用于预览。
    if (hand || bus.landmarks) {
      bus.landmarks = hand ?? null;
      bus.drawPreview?.();
    }
  }, [bus, detector]);

  /* ------------------------------ start ----------------------------- */
  const start = useCallback(async () => {
    if (bus.status === "running") return;

    stop();
    const controller = new AbortController();
    session.current = controller;
    const isCurrent = () => session.current === controller;
    bus.status = "loading";
    bus.message = { key: "hand.message.requestingCamera" };

    const fail = (err: unknown) => {
      if (!isCurrent()) return;
      stop();
      const name = (err as DOMException)?.name;
      const denied = name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError";
      bus.status = denied ? "denied" : "error";
      bus.message = denied ? { key: "hand.message.denied" } : describeHandError(err);
    };

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new HandSetupError("noCamera");
      }

      // 与摄像头授权并行，立即接住下载失败，避免等待权限时发生未处理的拒绝。
      let progress = 0;
      const assets = preloadGestureAssets(controller.signal, (p) => { progress = p; }).catch(fail);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: VIDEO_W },
          height: { ideal: VIDEO_H },
          facingMode: "user",
          frameRate: { ideal: 30, max: 30 },
        },
      });
      if (!isCurrent()) {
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
      if (!isCurrent()) return;

      /* ---------------- 模型：进度可见 + 有超时 ----------------
         摄像头已经通了，但模型可能还在下。这里持续把进度写进 bus.message，
         渲染和拖拽完全不受影响（模型只是并行准备）。 */
      bus.message = { key: "hand.message.preparingModel" };
      bus.progress = null;
      const progressTimer = window.setInterval(() => {
        if (!isCurrent()) return;
        bus.progress = Math.min(0.99, progress);
        bus.message = {
          key: "hand.message.downloading",
          params: { percent: Math.round(bus.progress * 100) },
        };
      }, 400);

      const clearProgress = () => window.clearInterval(progressTimer);
      controller.signal.addEventListener("abort", clearProgress, { once: true });
      const bytes = await assets;
      clearProgress();
      controller.signal.removeEventListener("abort", clearProgress);
      if (!bytes || !isCurrent()) return;
      bus.progress = null;
      bus.message = { key: "hand.message.preparingModel" };
      const ready = await initialize(controller, bytes);
      if (!isCurrent()) {
        ready.close();
        return;
      }
      engine.current = ready;

      bus.status = "running";
      bus.message = { key: "hand.message.ready" };
      bus.progress = null;

      let lastInfer = -Infinity;
      let lastVideoTime = -1;
      let busy = false;
      let frameId: number;
      const useVideoFrames = typeof video.requestVideoFrameCallback === "function";
      cancelFrame.current = () => {
        if (useVideoFrames) video.cancelVideoFrameCallback(frameId);
        else cancelAnimationFrame(frameId);
      };
      const schedule = () => {
        frameId = useVideoFrames ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      };
      const tick = async (now: number, metadata?: VideoFrameCallbackMetadata) => {
        if (!isCurrent()) return;
        schedule();
        const current = engine.current;
        const time = metadata?.mediaTime ?? video.currentTime;
        if (busy || !current || video.readyState < 2 || time === lastVideoTime ||
            now - lastInfer < INFER_INTERVAL_MS) return;
        lastVideoTime = time;
        lastInfer = now;
        busy = true;
        try {
          const result = await current.detect(video, now);
          if (isCurrent()) applyResult(result);
        } catch (error) {
          if (!isCurrent()) return;
          if (!current.worker) {
            fail(error);
            return;
          }
          // 某些设备初始化成功却无法传输视频帧，保留摄像头并切回主线程。
          current.close();
          resetGesture();
          try {
            const replacement = await initialize(controller, bytes, true);
            if (isCurrent()) engine.current = replacement;
            else replacement.close();
          } catch (fallbackError) {
            fail(fallbackError);
          }
        } finally {
          busy = false;
        }
      };
      schedule();
    } catch (err) {
      fail(err);
    }
  }, [bus, applyResult, resetGesture, stop]);

  /* --------------------------- 生命周期 ---------------------------- */
  useEffect(() => {
    bus.start = start;
    bus.stop = stop;
    bus.parkVideo = parkVideo;
  }, [bus, start, stop, parkVideo]);

  useEffect(() => stop, [stop]);
}
