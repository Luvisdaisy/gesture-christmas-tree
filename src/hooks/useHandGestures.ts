/**
 * useHandGestures.ts
 * ------------------------------------------------------------------
 * MediaPipe HandLandmarker 推理引擎 + 五指姿态通道。
 *
 * 关键约束（务必保留）：
 * 1. @mediapipe/tasks-vision 只在客户端动态 import；WASM / 模型走 public/
 *    静态资源（同源，见 lib/gestureAssets），绝不进入 Serverless 打包体积
 *    （否则 Vercel 50MB 限制会炸）。CDN 只作兜底。
 * 2. 推理循环是独立的 requestAnimationFrame + 时间节流（~16fps），
 *    与 R3F 的 useFrame 完全分离；渲染循环只读 ref，不做推理。
 * 3. 通道全部写进"ref 语义"的 bus：不 setState，不触发重渲染。
 *
 *   pose      { pose, fingers }  五指姿态 → 树 / 画廊 / 聚焦
 *   （V5 起不再有瞄准通道：POINT 直接聚焦离屏幕最近的那张照片）
 */

import { useCallback, useEffect, useRef } from "react";
import type { MessageDescriptor } from "@/i18n/messages";
import {
  createPoseDetector,
  palmSize,
  type FingerName,
  type FingerPhase,
  type HandPose,
} from "@/lib/fingerPose";
import { POSE } from "@/lib/constants";
import {
  getPrefetchProgress,
  MODEL_SOURCES,
  preloadGestureAssets,
  WASM_SOURCES,
  waitForPrefetch,
} from "@/lib/gestureAssets";
import type { GestureState } from "@/lib/gestureStateMachine";

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** WASM / 模型地址与首屏预热都收在 lib/gestureAssets（自托管优先，CDN 兜底） */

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

  status: HandStatus;
  /** 当前提示：只存文案键（+ 参数），由 HUD 按当前语言渲染 —— 切语言时提示会同步变 */
  message: MessageDescriptor | null;
  /** 模型下载进度 0..1；null 表示没有可用的进度信息 */
  progress: number | null;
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

type HandLandmarker = import("@mediapipe/tasks-vision").HandLandmarker;

export function useHandGestures(bus: GestureBus) {
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const rafRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /**
   * 尝试序号：每次 start() 自增，旧尝试在下一个 await 检查点发现序号变了就自行退出。
   * 比布尔锁好在——加载中再点"重试"能真正重来，而不是被静默吞掉。
   */
  const attemptRef = useRef(0);
  const aliveRef = useRef(true);

  const detectorRef = useRef(createPoseDetector());
  const lastInferRef = useRef(0);
  const lastVideoTimeRef = useRef(-1);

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
    detectorRef.current.reset();
  }, [bus]);

  const stop = useCallback(() => {
    // 让所有在飞的尝试失效：否则关掉摄像头后，还在下载的模型建完又会把循环拉起来
    attemptRef.current += 1;
    stopLoop();
    resetGesture();
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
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
  }, [bus, resetGesture, stopLoop]);

  /** 建立 landmarker：WASM 源依次降级（自托管 → CDN），模型源同样降级，GPU 失败回退 CPU */
  const createLandmarker = useCallback(async () => {
    // 首屏预热还在跑就先等它落地：否则 MediaPipe 会对同一个 URL 再发一遍请求，
    // 白白多下 11MB，而且两个下载互相抢带宽，反而更慢。
    await waitForPrefetch();

    const vision = await import("@mediapipe/tasks-vision");
    type WasmFileset = Awaited<
      ReturnType<typeof vision.FilesetResolver.forVisionTasks>
    >;
    let lastError: unknown = null;

    for (const wasmSource of WASM_SOURCES) {
      let fileset: WasmFileset;
      try {
        fileset = await vision.FilesetResolver.forVisionTasks(wasmSource);
      } catch (err) {
        lastError = err;
        continue;
      }

      for (const modelSource of MODEL_SOURCES) {
        for (const delegate of ["GPU", "CPU"] as const) {
          try {
            return await vision.HandLandmarker.createFromOptions(fileset, {
              baseOptions: {
                modelAssetPath: modelSource,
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
      }
    }
    throw lastError ?? new Error("HandLandmarker init failed");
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

    /* ---------------- 通道：五指姿态 ---------------- */
    // 优先用 worldLandmarks（米制 3D）：手指指向相机时不会被透视前缩误判成弯曲
    const geometry = trusted ? (world && world.length >= 21 ? world : hand) : null;
    const frame = detectorRef.current.update(geometry);
    bus.pose = frame.pose;
    bus.fingerPhases = frame.fingers;
    bus.handPresentRef.current = trusted;

    if (!hand) {
      bus.landmarks = null;
      return;
    }

    // 骨架预览始终跟随真实检测结果（低置信也画，方便用户调整手的位置）
    bus.landmarks = hand.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  }, [bus]);

  /* ------------------------------ start ----------------------------- */
  const start = useCallback(async () => {
    if (bus.status === "running") return;

    // 用户主动开启手势（点"开启手势控制"/呼出摄像头/错误重试）时才下载
    // 11MB 的 wasm + 模型：不再首屏预热，避免给只看一眼的访客白送流量。
    // 放在这里而不是各个按钮上，是因为所有入口最终都走 start()。
    preloadGestureAssets();

    // 新尝试：让上一次（可能还卡在下载里）的尝试自行作废，重试才有意义
    const attempt = ++attemptRef.current;
    const isCurrent = () => aliveRef.current && attemptRef.current === attempt;

    bus.status = "loading";
    bus.message = { key: "hand.message.requestingCamera" };

    // 旧尝试遗留的摄像头先收掉，新尝试会自己建
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (bus.videoEl) {
      bus.videoEl.srcObject = null;
      bus.videoEl.remove();
      bus.videoEl = null;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new HandSetupError("noCamera");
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
        const p = getPrefetchProgress();
        bus.progress = p;
        if (p !== null) {
          bus.message = {
            key: "hand.message.downloading",
            params: { percent: Math.round(p * 100) },
          };
        } else {
          bus.message = { key: "hand.message.preparingModel" };
        }
      }, 400);

      let timedOut = false;
      const work = createLandmarker();
      let landmarker: HandLandmarker | null = null;
      try {
        landmarker = await Promise.race([
          work,
          new Promise<null>((resolve) => {
            window.setTimeout(() => {
              timedOut = true;
              resolve(null);
            }, MODEL_TIMEOUT_MS);
          }),
        ]);
      } finally {
        window.clearInterval(progressTimer);
      }

      if (timedOut) {
        // 超时后底层可能还会建成功，回收掉，别留一个没人用的实例
        void work.then((l) => l?.close()).catch(() => {});
        throw new HandSetupError("timeout");
      }
      if (!landmarker) throw new HandSetupError("model");
      if (!isCurrent()) {
        landmarker.close();
        return;
      }
      landmarkerRef.current = landmarker;

      bus.status = "running";
      bus.message = { key: "hand.message.ready" };
      bus.progress = null;
      stopLoop();
      lastInferRef.current = 0;
      lastVideoTimeRef.current = -1;
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      // 已被新的尝试 / stop() 取代：什么都不用做，现场交给接管方
      if (!isCurrent()) return;

      const name = (err as DOMException)?.name ?? "";
      const denied =
        name === "NotAllowedError" ||
        name === "PermissionDeniedError" ||
        name === "SecurityError";

      bus.status = denied ? "denied" : "error";
      bus.progress = null;
      bus.message = denied ? { key: "hand.message.denied" } : describeHandError(err);

      // 摄像头已拿到但模型失败：把轨道收掉，避免指示灯常亮
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (bus.videoEl) {
        bus.videoEl.srcObject = null;
        bus.videoEl.remove();
        bus.videoEl = null;
      }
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
}
