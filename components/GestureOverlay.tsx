"use client";

/**
 * GestureOverlay.tsx
 * ------------------------------------------------------------------
 * 极简 HUD：
 * - 首次进入的手势引导浮层（localStorage 记住，不再自动弹）
 * - 右上角小按钮：呼出/隐藏摄像头预览（含关键点骨架，可选透明化工具）
 * - 上传按钮 + 极简图片管理
 * - 剩余空间全部留给 3D 场景
 *
 * 注意：这里读 bus 用的是低频轮询，绝不在渲染循环里 setState。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { GestureBus, HandStatus } from "@/hooks/useHandGestures";
import type { CardItem } from "@/hooks/useImageUpload";

const GUIDE_KEY = "xmas-gesture-guide-v1";

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

type Props = {
  bus: GestureBus;
  cards: CardItem[];
  onFiles: (files: FileList | File[]) => void;
  onRemoveCard: (id: string) => void;
  onClearCards: () => void;
  particleCount: number;
  bloomIntensity: number;
  qualityLevel: number;
};

const STATUS_TEXT: Record<HandStatus, string> = {
  idle: "手势未开启",
  loading: "正在启动…",
  running: "手势已就绪",
  denied: "摄像头被拒绝",
  error: "手势不可用",
};

export default function GestureOverlay({
  bus,
  cards,
  onFiles,
  onRemoveCard,
  onClearCards,
  particleCount,
  bloomIntensity,
  qualityLevel,
}: Props) {
  const [showGuide, setShowGuide] = useState(false);
  const [showCam, setShowCam] = useState(false);
  const [status, setStatus] = useState<HandStatus>(bus.status);
  const [message, setMessage] = useState(bus.message);
  const [handPresent, setHandPresent] = useState(false);
  const [pinching, setPinching] = useState(false);
  const [gestureState, setGestureState] = useState<string>(bus.gestureState);

  const fileRef = useRef<HTMLInputElement>(null);
  const camBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /* ---------------- 首次引导 ---------------- */
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (localStorage.getItem(GUIDE_KEY)) return;
    const t = window.setTimeout(() => setShowGuide(true), 1100);
    return () => window.clearTimeout(t);
  }, []);

  const dismissGuide = useCallback((enableCamera: boolean) => {
    setShowGuide(false);
    try {
      localStorage.setItem(GUIDE_KEY, "1");
    } catch {
      /* 隐私模式下忽略 */
    }
    if (enableCamera) void bus.start();
  }, [bus]);

  /* ---------------- 低频同步 bus 状态 ---------------- */
  useEffect(() => {
    const id = window.setInterval(() => {
      setStatus((prev) => (prev === bus.status ? prev : bus.status));
      setMessage((prev) => (prev === bus.message ? prev : bus.message));
      setHandPresent((prev) => {
        const next = bus.handPresentRef.current;
        return prev === next ? prev : next;
      });
      setPinching((prev) =>
        prev === bus.pinchRef.current.active ? prev : bus.pinchRef.current.active,
      );
      setGestureState((prev) =>
        prev === bus.gestureState ? prev : bus.gestureState,
      );
    }, 320);
    return () => window.clearInterval(id);
  }, [bus]);

  /* ---------------- 摄像头预览：把 video 挪进小窗 ---------------- */
  useEffect(() => {
    const video = bus.videoEl;
    const box = camBox.current;
    if (!showCam) {
      if (video) bus.parkVideo();
      return;
    }
    if (!video || !box) return;
    video.style.cssText =
      "width:100%;height:100%;object-fit:cover;transform:scaleX(-1);background:#000;";
    box.appendChild(video);
    return () => {
      bus.parkVideo();
    };
  }, [showCam, status, bus]);

  /* ---------------- 预览骨架：只在开启预览时跑 rAF ---------------- */
  useEffect(() => {
    if (!showCam) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const box = canvas.parentElement;
      if (!box) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const lm = bus.landmarks;
      if (!lm || lm.length < 21) return;

      const px = (p: { x: number }) => (1 - p.x) * w; // 与镜像预览对齐
      const py = (p: { y: number }) => p.y * h;

      ctx.lineWidth = 1.4;
      ctx.strokeStyle = "rgba(245, 197, 66, 0.55)";
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(px(lm[a]), py(lm[a]));
        ctx.lineTo(px(lm[b]), py(lm[b]));
      }
      ctx.stroke();

      for (let i = 0; i < 21; i++) {
        const isKey = i === 4 || i === 8;
        ctx.beginPath();
        ctx.arc(px(lm[i]), py(lm[i]), isKey ? 3.6 : 2, 0, Math.PI * 2);
        ctx.fillStyle = isKey ? "#ffffff" : "rgba(255,255,255,0.7)";
        ctx.fill();
      }

      // 捏合连线
      ctx.beginPath();
      ctx.moveTo(px(lm[4]), py(lm[4]));
      ctx.lineTo(px(lm[8]), py(lm[8]));
      ctx.strokeStyle = bus.pinchRef.current.active
        ? "rgba(245, 197, 66, 0.95)"
        : "rgba(255,255,255,0.28)";
      ctx.lineWidth = bus.pinchRef.current.active ? 2 : 1;
      ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [showCam, bus]);

  const toggleCamera = useCallback(async () => {
    if (bus.status !== "running") {
      await bus.start();
      setShowCam(true);
      setStatus(bus.status);
      setMessage(bus.message);
      return;
    }
    setShowCam((v) => !v);
  }, [bus]);

  const pickFiles = useCallback(() => fileRef.current?.click(), []);

  const onFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length) onFiles(e.target.files);
      e.target.value = ""; // 允许重复选择同一张图
    },
    [onFiles],
  );

  const needsAttention = status === "denied" || status === "error";

  return (
    <>
      {/* 只让 HUD 自身接收指针事件，避免抢占场景拖拽 */}
      <div className="pointer-events-none absolute inset-0 z-20 select-none">
        {/* ---------------- 左上：标题 ---------------- */}
        <header className="pointer-events-none absolute left-6 top-6 animate-fade-in md:left-9 md:top-8">
          <p className="text-[10px] uppercase tracking-[0.46em] text-gold/60">
            gesture edition
          </p>
          <h1 className="mt-2 text-[15px] font-light tracking-[0.16em] text-white/85">
            手势光影圣诞树
          </h1>
          <p className="mt-1.5 text-[10.5px] tracking-[0.06em] text-white/35">
            {particleCount.toLocaleString("en-US")} particles · bloom{" "}
            {bloomIntensity > 0 ? bloomIntensity.toFixed(1) : "off"} · LOD{" "}
            {qualityLevel + 1}/3
          </p>
        </header>

        {/* ---------------- 右上：工具栏 ---------------- */}
        <div
          className="pointer-events-auto absolute right-5 top-5 flex items-center gap-2 md:right-7 md:top-7"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <IconButton
            label={showCam ? "隐藏摄像头预览" : "呼出摄像头预览"}
            active={showCam}
            onClick={() => void toggleCamera()}
          >
            <CameraIcon />
            <span
              className={`absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ${
                status === "running"
                  ? "bg-gold"
                  : needsAttention
                    ? "bg-red-400"
                    : "bg-white/25"
              }`}
            />
          </IconButton>

          <IconButton label="上传照片" onClick={pickFiles}>
            <PlusIcon />
          </IconButton>

          <IconButton label="手势说明" onClick={() => setShowGuide(true)}>
            <HelpIcon />
          </IconButton>

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={onFileChange}
          />
        </div>

        {/* ---------------- 右下：摄像头预览（默认不存在） ---------------- */}
        {showCam && (
          <div
            className="pointer-events-auto absolute bottom-6 right-6 w-[236px] animate-rise-in overflow-hidden rounded-2xl border border-white/12 bg-black/70 shadow-[0_18px_60px_rgba(0,0,0,0.55)] backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="relative h-[168px] w-full bg-black">
              <div ref={camBox} className="absolute inset-0" />
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
              {status !== "running" && (
                <div className="absolute inset-0 flex items-center justify-center text-[11px] text-white/45">
                  {STATUS_TEXT[status]}
                </div>
              )}
              <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-black/45 px-2 py-1 text-[9px] uppercase tracking-[0.18em] text-white/65">
                <span
                  className={`h-1 w-1 rounded-full ${handPresent ? "bg-gold" : "bg-white/30"}`}
                />
                {pinching ? "pinch" : handPresent ? "hand" : "idle"}
              </div>
              <button
                type="button"
                onClick={() => setShowCam(false)}
                aria-label="隐藏预览"
                className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white/60 transition hover:text-white"
              >
                <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <div className="flex items-center justify-between px-3 py-2 text-[10px] text-white/35">
              <span>{STATUS_TEXT[status]}</span>
              <button
                type="button"
                onClick={() => {
                  bus.stop();
                  setShowCam(false);
                  setStatus("idle");
                }}
                className="text-white/40 underline decoration-white/20 underline-offset-2 transition hover:text-gold"
              >
                关闭摄像头
              </button>
            </div>
          </div>
        )}

        {/* ---------------- 左下：照片 + 形态 ---------------- */}
        <div
          className="pointer-events-auto absolute bottom-6 left-6 flex max-w-[62vw] flex-col gap-3 md:bottom-8 md:left-9"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {cards.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {cards.map((c) => (
                <div
                  key={c.id}
                  className="group relative h-10 w-10 overflow-hidden rounded-[6px] border border-white/15 bg-white/5"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={c.url}
                    alt={c.name}
                    className="h-full w-full object-cover opacity-90 transition group-hover:opacity-100"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveCard(c.id)}
                    aria-label={`移除 ${c.name}`}
                    className="absolute inset-0 flex items-center justify-center bg-black/65 text-[13px] leading-none text-white/80 opacity-0 transition group-hover:opacity-100"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={pickFiles}
              className="rounded-full border border-gold/25 bg-gold/[0.07] px-4 py-2 text-[11px] tracking-[0.08em] text-gold/90 transition hover:border-gold/50 hover:bg-gold/[0.12]"
            >
              {cards.length ? `已选 ${cards.length} 张` : "上传照片"}
            </button>


            {cards.length > 0 && (
              <button
                type="button"
                onClick={onClearCards}
                className="px-1.5 py-2 text-[10.5px] text-white/25 transition hover:text-white/55"
              >
                清空
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-[10px] tracking-[0.05em] text-white/40">
            <span
              className={`h-1 w-1 rounded-full ${
                status === "running"
                  ? pinching
                    ? "bg-gold"
                    : "bg-emerald-400/70"
                  : needsAttention
                    ? "bg-red-400/80"
                    : "bg-white/20"
              }`}
            />
            <span>{message || STATUS_TEXT[status]}</span>
            {status === "running" && (
              <span className="rounded-full border border-white/10 px-1.5 py-[1px] text-[9px] uppercase tracking-[0.16em] text-white/35">
                {gestureState}
              </span>
            )}
            {status === "running" && !handPresent && (
              <span className="text-white/30">· 把手放进画面</span>
            )}
          </div>
        </div>

        {/* ---------------- 失败提示 ---------------- */}
        {needsAttention && (
          <div
            className="pointer-events-auto absolute bottom-[96px] left-1/2 -translate-x-1/2 animate-fade-in rounded-full border border-red-400/20 bg-red-400/[0.06] px-4 py-2 text-[11px] text-red-200/80 backdrop-blur"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {message}
            <button
              type="button"
              onClick={() => void bus.start()}
              className="ml-3 text-gold/80 underline underline-offset-2 hover:text-gold"
            >
              重试
            </button>
          </div>
        )}
      </div>

      {/* ---------------- 首次手势引导 ---------------- */}
      {showGuide && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-5 backdrop-blur-[6px] animate-fade-in"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-[420px] animate-rise-in rounded-[26px] border border-white/10 bg-[#0a1210]/85 p-8 shadow-[0_30px_120px_rgba(0,0,0,0.7)]">
            <p className="text-[10px] uppercase tracking-[0.4em] text-gold/55">
              how to play
            </p>
            <h2 className="mt-3 text-[19px] font-light tracking-[0.06em] text-white/90">
              捏一下，把照片铺开
            </h2>

            <div className="my-5 flex items-center justify-center">
              <HandGlyph />
            </div>

            <ul className="space-y-2.5 text-[12.5px] leading-[1.75] text-white/55">
              <li className="flex gap-2.5">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold/70" />
                <span>
                  <span className="text-gold/90">捏合手指</span>
                  → 照片聚成水平画廊并自动轮播，星光同时散开。
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold/70" />
                <span>
                  <span className="text-gold/90">松开手指</span>
                  → 照片回到圣诞树四周，粒子聚回树形。
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold/70" />
                <span>
                  <span className="text-gold/90">食指悬停某张照片 0.7 秒</span>
                  → 放大查看，捏合退出。
                </span>
              </li>
            </ul>

            <p className="mt-4 text-[11px] leading-[1.8] text-white/28">
              摄像头画面默认不显示，只在本机推理，不上传任何数据。
            </p>

            <div className="mt-7 flex items-center gap-3">
              <button
                type="button"
                onClick={() => dismissGuide(true)}
                className="flex-1 rounded-full bg-gold px-4 py-2.5 text-[12px] font-medium tracking-[0.08em] text-[#1a1204] transition hover:bg-[#ffd35c]"
              >
                开启手势控制
              </button>
              <button
                type="button"
                onClick={() => dismissGuide(false)}
                className="rounded-full border border-white/12 px-4 py-2.5 text-[12px] tracking-[0.06em] text-white/45 transition hover:border-white/25 hover:text-white/70"
              >
                先看看
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 小组件                                                              */
/* ------------------------------------------------------------------ */

function IconButton({
  children,
  label,
  onClick,
  active,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`relative flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition ${
        active
          ? "border-gold/45 bg-gold/10 text-gold"
          : "border-white/10 bg-white/[0.045] text-white/55 hover:border-white/25 hover:text-white/85"
      }`}
    >
      {children}
    </button>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.2a2 2 0 0 0 1.7-1l.35-.6A1.6 1.6 0 0 1 11.1 4h1.8a1.6 1.6 0 0 1 1.35.4l.35.6a2 2 0 0 0 1.7 1h1.2A2.5 2.5 0 0 1 21 8.5v8A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5v-8Z" />
      <circle cx="12" cy="12.5" r="3.4" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.4a2.5 2.5 0 0 1 4.7 1c0 1.7-2.3 2-2.3 3.6" strokeLinecap="round" />
      <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 纯 SVG 手势示意：拇指 + 食指捏合 */
function HandGlyph() {
  return (
    <svg viewBox="0 0 220 120" className="h-[104px] w-full">
      <defs>
        <linearGradient id="glyphGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F5C542" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#D4A017" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      {/* 掌 */}
      <path
        d="M62 108c-8-14-10-30-7-44 2-8 12-9 14-1l4 12V42c0-6 8-6 8 0v22"
        fill="none"
        stroke="url(#glyphGold)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* 食指 */}
      <path
        d="M81 64V34c0-6 8-6 8 0v20"
        fill="none"
        stroke="url(#glyphGold)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* 拇指 */}
      <path
        d="M55 56c-8-2-12 6-6 11l16 14"
        fill="none"
        stroke="url(#glyphGold)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* 指尖两个光点 */}
      <circle cx="85" cy="33" r="4.5" fill="#F5C542" opacity="0.9" />
      <circle cx="47" cy="67" r="4.5" fill="#F5C542" opacity="0.9" />
      <path d="M85 33 47 67" stroke="#F5C542" strokeWidth="1" strokeDasharray="3 4" opacity="0.55" />

      {/* 旋转指示 */}
      <path
        d="M132 60a28 28 0 1 0 28 28"
        fill="none"
        stroke="#F5C542"
        strokeOpacity="0.35"
        strokeWidth="1.4"
        strokeDasharray="4 6"
      />
      <path d="M160 88l1.6-9.4-8.6 4.4z" fill="#F5C542" fillOpacity="0.5" />
      <text x="139" y="52" fill="#F5C542" fillOpacity="0.4" fontSize="9" letterSpacing="2">
        PINCH
      </text>
    </svg>
  );
}
