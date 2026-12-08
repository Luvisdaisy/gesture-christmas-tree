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
import type { FingerName, HandPose } from "@/lib/fingerPose";
import BrandMark, { NICK_MAX, brandScriptFont } from "./BrandMark";
import type { CardItem } from "@/hooks/useImageUpload";

const GUIDE_KEY = "xmas-gesture-guide-v1";
const NICK_KEY = "xmas-nickname";

/** 读取已保存的昵称；null 表示还没读过（SSR 兜底用） */
function readNickname(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.localStorage.getItem(NICK_KEY);
    return v === null ? "" : v.slice(0, NICK_MAX);
  } catch {
    return "";
  }
}

/** 是否需要弹昵称：只有"从没存过"才问，空串也算答过 */
function shouldAskName(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(NICK_KEY) === null;
  } catch {
    return true;
  }
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

type Props = {
  bus: GestureBus;
  cards: CardItem[];
  onFiles: (files: FileList | File[]) => void;
  onRemoveCard: (id: string) => void;
  onClearCards: () => void;
};

const STATUS_TEXT: Record<HandStatus, string> = {
  idle: "手势未开启",
  loading: "正在启动…",
  running: "手势已就绪",
  denied: "摄像头被拒绝",
  error: "手势不可用",
};

/** 姿态 → 预览角标文案（NONE 显示 idle） */
const POSE_LABEL: Record<HandPose, string> = {
  OPEN: "palm",
  FIST: "fist",
  POINT: "point",
  OTHER: "—",
  NONE: "idle",
};

/** 预览里高亮的 5 个指尖与对应的手指名 */
const FINGERTIPS: ReadonlyArray<readonly [number, FingerName]> = [
  [4, "thumb"],
  [8, "index"],
  [12, "middle"],
  [16, "ring"],
  [20, "pinky"],
];

export default function GestureOverlay({
  bus,
  cards,
  onFiles,
  onRemoveCard,
  onClearCards,
}: Props) {
  const [showSettings, setShowSettings] = useState(false);
  const [showCam, setShowCam] = useState(false);
  const [status, setStatus] = useState<HandStatus>(bus.status);
  const [message, setMessage] = useState(bus.message);
  const [progress, setProgress] = useState<number | null>(bus.progress);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [handPresent, setHandPresent] = useState(false);
  const [pose, setPose] = useState<HandPose>("NONE");
  /** 昵称（可为空串）；null 表示还没读到（SSR 兜底） */
  const [nickname, setNickname] = useState<string | null>(readNickname);
  const [askName, setAskName] = useState<boolean>(shouldAskName);
  const [nameDraft, setNameDraft] = useState("");

  const fileRef = useRef<HTMLInputElement>(null);
  const camBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /* ---------------- 昵称：首次进入要求填一个（可留空） ---------------- */
  // 正常路径已在 useState 初始化时读到；这里只兜底 SSR / 极端情况
  useEffect(() => {
    if (nickname !== null) return;
    setNickname(readNickname() ?? "");
    setAskName(shouldAskName());
  }, [nickname]);

  const saveNickname = useCallback((value: string) => {
    const next = value.slice(0, NICK_MAX);
    setNickname(next);
    try {
      window.localStorage.setItem(NICK_KEY, next);
    } catch {
      /* 写不进去也不影响当前会话 */
    }
  }, []);

  const finishName = useCallback(
    (value: string) => {
      saveNickname(value.slice(0, NICK_MAX));
      setAskName(false);
    },
    [saveNickname],
  );

  /* ---------------- 设置卡：首次自动弹一次（等昵称填完再弹） ---------------- */
  useEffect(() => {
    if (askName) return;
    if (typeof window === "undefined") return;
    if (localStorage.getItem(GUIDE_KEY)) return;
    const t = window.setTimeout(() => setShowSettings(true), 900);
    return () => window.clearTimeout(t);
  }, [askName]);

  /* 打开设置卡时，把昵称输入框同步成当前值 */
  useEffect(() => {
    if (!showSettings) return;
    setNameDraft(nickname ?? "");
  }, [showSettings, nickname]);

  /** 关掉设置卡（点外部 / 按 Esc / 保存后 / 底部按钮都走这里），顺手记下"已看过" */
  const closeSettings = useCallback(() => {
    setShowSettings(false);
    try {
      localStorage.setItem(GUIDE_KEY, "1");
    } catch {
      /* 隐私模式下忽略 */
    }
  }, []);

  const dismissSettings = useCallback(
    (enableCamera: boolean) => {
      closeSettings();
      if (enableCamera) void bus.start();
    },
    [bus, closeSettings],
  );

  /** 电脑端 Esc 关闭设置卡 */
  useEffect(() => {
    if (!showSettings) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      closeSettings();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSettings, closeSettings]);

  /** 设置卡里保存昵称（空串也算有效值：等于"不要昵称"），保存后直接关卡片 */
  const saveNameFromSettings = useCallback(() => {
    saveNickname(nameDraft);
    closeSettings();
  }, [nameDraft, saveNickname, closeSettings]);

  /* ---------------- 低频同步 bus 状态 ---------------- */
  useEffect(() => {
    const id = window.setInterval(() => {
      setStatus((prev) => (prev === bus.status ? prev : bus.status));
      setMessage((prev) => (prev === bus.message ? prev : bus.message));
      setProgress((prev) => (prev === bus.progress ? prev : bus.progress));
      setVideoEl((prev) => (prev === bus.videoEl ? prev : bus.videoEl));
      setHandPresent((prev) => {
        const next = bus.handPresentRef.current;
        return prev === next ? prev : next;
      });
      setPose((prev) => (prev === bus.pose ? prev : bus.pose));
    }, 320);
    return () => window.clearInterval(id);
  }, [bus]);

  /* ---------------- 摄像头预览：把 video 挪进小窗 ----------------
     video 是引擎异步创建的，所以依赖 videoEl 而不是只依赖 status：
     加载中预览窗先出现，video 一到就自动接进去。 */
  useEffect(() => {
    const box = camBox.current;
    if (!showCam) {
      if (videoEl) bus.parkVideo();
      return;
    }
    if (!videoEl || !box) return;
    videoEl.style.cssText =
      "width:100%;height:100%;object-fit:cover;transform:scaleX(-1);background:#000;";
    box.appendChild(videoEl);
    return () => {
      bus.parkVideo();
    };
  }, [showCam, videoEl, bus]);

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
      if (
        canvas.width !== Math.round(w * dpr) ||
        canvas.height !== Math.round(h * dpr)
      ) {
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

      // 五指指尖按伸直 / 弯曲着色：伸直的指头亮金，弯曲的暗灰
      for (const [index, name] of FINGERTIPS) {
        const point = lm[index];
        if (!point) continue;
        const extended = bus.fingerPhases[name] === "extended";
        ctx.beginPath();
        ctx.arc(px(point), py(point), extended ? 4.2 : 2.4, 0, Math.PI * 2);
        ctx.fillStyle = extended ? "#F5C542" : "rgba(255,255,255,0.35)";
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [showCam, bus]);

  const toggleCamera = useCallback(() => {
    if (bus.status === "running") {
      setShowCam((v) => !v);
      return;
    }
    // 不 await：模型可能还要几十秒，先把预览窗打开、把进度显示出来，
    // 期间场景的拖拽 / 上传照片照常可用。
    void bus.start();
    setShowCam(true);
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
        <BrandMark name={nickname ?? ""} onSave={saveNickname} />

        {/* ---------------- 右上：工具栏 ---------------- */}
        <div
          className="pointer-events-auto absolute right-5 top-5 flex items-center gap-2 md:right-7 md:top-7"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <IconButton
            label={showCam ? "隐藏摄像头预览" : "呼出摄像头预览"}
            active={showCam}
            onClick={toggleCamera}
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

          <IconButton label="设置" onClick={() => setShowSettings(true)}>
            <GearIcon />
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
              <canvas
                ref={canvasRef}
                className="absolute inset-0 h-full w-full"
              />
              {status !== "running" && (
                <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-[11px] text-white/45">
                  {status === "loading" ? message : STATUS_TEXT[status]}
                </div>
              )}
              <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-black/45 px-2 py-1 text-[9px] uppercase tracking-[0.18em] text-white/65">
                <span
                  className={`h-1 w-1 rounded-full ${handPresent ? "bg-gold" : "bg-white/30"}`}
                />
                {handPresent ? POSE_LABEL[pose] : "idle"}
              </div>
              <button
                type="button"
                onClick={() => setShowCam(false)}
                aria-label="隐藏预览"
                className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white/60 transition hover:text-white"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-3 w-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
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

        {/* ---------------- 左下：照片缩略图 + 上传/清空（不再显示手势状态文字） ---------------- */}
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
        </div>

        {/* ---------------- 加载中：不挡场景，只报进度 ----------------
            模型没准备好之前，树 / 拖拽 / 上传照片都照常可用，
            所以这里只是一个小卡片，不遮罩、不锁交互。 */}
        {status === "loading" && (
          <div
            className="pointer-events-auto absolute bottom-[96px] left-1/2 flex w-[min(92vw,360px)] -translate-x-1/2 animate-fade-in flex-col gap-2 rounded-2xl border border-white/10 bg-black/55 px-4 py-3 backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse-dot rounded-full bg-gold" />
              <span className="flex-1 truncate text-[11px] text-white/65">
                {message}
              </span>
              <button
                type="button"
                onClick={() => bus.stop()}
                className="shrink-0 text-[10.5px] text-white/35 underline decoration-white/20 underline-offset-2 transition hover:text-white/70"
              >
                取消
              </button>
            </div>
            <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full bg-gold/70 transition-[width] duration-300 ${
                  progress === null ? "animate-pulse" : ""
                }`}
                style={{ width: `${Math.round((progress ?? 0.35) * 100)}%` }}
              />
            </div>
            <p className="text-[10px] leading-[1.5] text-white/28">
              场景可以先照常玩，准备好后手势自动生效
            </p>
          </div>
        )}

        {/* ---------------- 失败提示：说清楚 + 给重试 ---------------- */}
        {needsAttention && (
          <div
            className="pointer-events-auto absolute bottom-[96px] left-1/2 flex w-[min(92vw,400px)] -translate-x-1/2 animate-fade-in flex-col gap-2.5 rounded-2xl border border-red-400/25 bg-[#1a0d0d]/85 px-4 py-3 backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p className="text-[11px] leading-[1.6] text-red-200/85">{message}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void bus.start()}
                className="rounded-full border border-gold/40 bg-gold/10 px-3.5 py-1.5 text-[11px] tracking-[0.06em] text-gold/90 transition hover:border-gold/70 hover:bg-gold/20"
              >
                重试
              </button>
              <span className="text-[10px] leading-[1.5] text-white/30">
                {status === "denied"
                  ? "在地址栏允许摄像头后点重试"
                  : "检查网络后点重试，已下载的部分不会重复下载"}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ---------------- 昵称入口（首次进入） ---------------- */}
      {askName && (
        <div
          className="absolute inset-0 z-40 flex animate-fade-in items-center justify-center bg-black/70 px-5 backdrop-blur-[8px]"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              finishName(nameDraft);
            }}
            className="w-full max-w-[400px] animate-rise-in rounded-[26px] border border-white/10 bg-[#0a1210]/92 p-8 shadow-[0_30px_120px_rgba(0,0,0,0.7)]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p
              className={`${brandScriptFont.className} brand-script brand-script-compact whitespace-nowrap`}
            >
              Merry Christmas
            </p>
            <h2 className="mt-1 text-[15px] font-light tracking-[0.08em] text-white/85">
              先留个名字吧
            </h2>
            <p className="mt-1.5 text-[11px] leading-[1.7] text-white/35">
              会显示在左上角，最多 12 个字符，也可以留空。
              留空后仍可在右上角「设置」里随时添加或修改。
            </p>

            <input
              autoFocus
              value={nameDraft}
              maxLength={NICK_MAX}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="昵称（可留空）"
              aria-label="昵称"
              className="mt-5 w-full rounded-xl border border-white/12 bg-white/[0.04] px-4 py-3 text-[15px] text-white/90 outline-none transition placeholder:text-white/25 focus:border-gold/50"
            />
            <div className="mt-1 text-right text-[10px] tabular-nums text-white/25">
              {nameDraft.length}/{NICK_MAX}
            </div>

            <div className="mt-4 flex items-center gap-3">
              <button
                type="submit"
                className="flex-1 rounded-full bg-gold px-4 py-2.5 text-[12px] font-medium tracking-[0.08em] text-[#1a1204] transition hover:bg-[#ffd35c]"
              >
                进入
              </button>
              <button
                type="button"
                onClick={() => finishName("")}
                className="rounded-full border border-white/12 px-4 py-2.5 text-[12px] tracking-[0.06em] text-white/45 transition hover:border-white/25 hover:text-white/70"
              >
                留空进入
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ---------------- 设置卡：昵称 + 玩法（首次进入自动弹一次）
          关闭方式：点外部 / 电脑端 Esc / 保存后自动关 / 底部按钮 ---------------- */}
      {showSettings && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-5 backdrop-blur-[6px] animate-fade-in"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            // 只有点在自己（遮罩）上才关；点卡片内部由下面的 onClick 截住
            if (e.target === e.currentTarget) closeSettings();
          }}
        >
          <div
            className="w-full max-w-[420px] animate-rise-in rounded-[26px] border border-white/10 bg-[#0a1210]/85 p-8 shadow-[0_30px_120px_rgba(0,0,0,0.7)]"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[10px] uppercase tracking-[0.4em] text-gold/55">
              settings
            </p>
            <h2 className="mt-3 text-[19px] font-light tracking-[0.06em] text-white/90">
              设置
            </h2>

            {/* 昵称 */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveNameFromSettings();
              }}
              className="mt-5"
            >
              <div className="flex items-center gap-2">
                <input
                  value={nameDraft}
                  maxLength={NICK_MAX}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder="昵称（可留空）"
                  aria-label="昵称"
                  className="min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.04] px-3.5 py-2.5 text-[14px] text-white/90 outline-none transition placeholder:text-white/25 focus:border-gold/50"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-full border border-gold/40 bg-gold/10 px-3.5 py-2.5 text-[11px] tracking-[0.08em] text-gold/85 transition hover:border-gold/70 hover:bg-gold/20"
                >
                  保存
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-white/25">
                <span>留空则左上角不显示昵称</span>
                <span className="tabular-nums">
                  {nameDraft.length}/{NICK_MAX}
                </span>
              </div>
            </form>

            {/* 玩法 */}
            <ul className="mt-5 list-disc space-y-1.5 border-t border-white/10 pl-[18px] pt-5 text-[13px] leading-[1.9] text-white/60 marker:text-gold/55">
              <li>张开五指：照片回到圣诞树四周，场景恢复自转</li>
              <li>握拳：照片聚成水平画廊，并自动轮播</li>
              <li>只伸出食指悬停某张照片 0.7 秒：放大查看</li>
              <li>张开手掌（回树）或握拳（回画廊）：退出聚焦</li>
            </ul>

            <p className="mt-3 text-[11px] leading-[1.8] text-white/28">
              摄像头画面默认不显示，只在本机推理，不上传任何数据。
            </p>

            <div className="mt-6 flex items-center gap-3">
              {status === "running" ? (
                <button
                  type="button"
                  onClick={() => dismissSettings(false)}
                  className="flex-1 rounded-full bg-gold px-4 py-2.5 text-[12px] font-medium tracking-[0.08em] text-[#1a1204] transition hover:bg-[#ffd35c]"
                >
                  完成
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => dismissSettings(true)}
                    className="flex-1 rounded-full bg-gold px-4 py-2.5 text-[12px] font-medium tracking-[0.08em] text-[#1a1204] transition hover:bg-[#ffd35c]"
                  >
                    开启手势控制
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissSettings(false)}
                    className="rounded-full border border-white/12 px-4 py-2.5 text-[12px] tracking-[0.06em] text-white/45 transition hover:border-white/25 hover:text-white/70"
                  >
                    先看看
                  </button>
                </>
              )}
            </div>

            {/* 首次开启要下 11MB 模型：先说清楚，别让用户以为卡死了 */}
            {status !== "running" && (
              <p className="mt-3 text-center text-[10px] leading-[1.7] text-white/22">
                首次开启需下载约 11MB 手势模型，之后会缓存 30 天
              </p>
            )}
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
    <svg
      viewBox="0 0 24 24"
      className="h-[15px] w-[15px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.2a2 2 0 0 0 1.7-1l.35-.6A1.6 1.6 0 0 1 11.1 4h1.8a1.6 1.6 0 0 1 1.35.4l.35.6a2 2 0 0 0 1.7 1h1.2A2.5 2.5 0 0 1 21 8.5v8A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5v-8Z" />
      <circle cx="12" cy="12.5" r="3.4" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[15px] w-[15px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[15px] w-[15px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
