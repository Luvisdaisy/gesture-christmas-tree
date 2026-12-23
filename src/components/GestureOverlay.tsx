/**
 * GestureOverlay.tsx
 * ------------------------------------------------------------------
 * 极简 HUD：
 * - 首次进入的「指引」卡片（localStorage 记住，不再自动弹；昵称也在这张卡里维护）
 * - 右上角工具栏：语言切换、摄像头预览、指引、仓库和个人主页
 * - 上传按钮 + 极简图片管理
 * - 剩余空间全部留给 3D 场景
 *
 * 文案全部走 i18n（键见 src/i18n/messages.ts），这里不出现任何硬编码中文/英文；
 * bus 里的运行时消息也只存"键 + 参数"，切换语言时正在显示的报错会一起变。
 *
 * 注意：这里读 bus 用的是低频轮询，绝不在渲染循环里 setState。
 */

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { GestureBus, HandStatus } from "@/hooks/useHandGestures";
import type { FingerName, HandPose } from "@/lib/fingerPose";
import { useI18n } from "@/i18n/useI18n";
import { sameMessage, type MessageDescriptor, type MessageKey } from "@/i18n/messages";
import BrandMark, { NICK_MAX } from "./BrandMark";
import LanguageSwitch from "./LanguageSwitch";
import type { WebGLRenderer } from "three";
import { DEFAULT_SPEEDS, MAX_CARDS } from "@/lib/constants";
import PosterDialog from "./PosterDialog";
import type { CardItem } from "@/hooks/useImageUpload";
import type { SceneInput, ViewPose } from "@/lib/gestureStateMachine";
import type { VideoPerformance } from "@/lib/beatmap";

const VideoDialog = lazy(() => import("./VideoDialog"));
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
  input: SceneInput;
  onPerformance: (show: VideoPerformance | null) => void;
  invalid: boolean;
  rendererRef: React.RefObject<WebGLRenderer | null>;
  reduced: boolean;
  bus: GestureBus;
  cards: CardItem[];
  onFiles: (files: FileList | File[], replace?: boolean) => number;
  onRemoveCard: (id: string) => void;
  onClearCards: () => void;
};

/** 引擎状态 → 文案键 */
const STATUS_KEY: Record<HandStatus, MessageKey> = {
  idle: "status.idle",
  loading: "status.loading",
  running: "status.running",
  denied: "status.denied",
  error: "status.error",
};

/** 姿态 → 预览角标文案键（NONE 显示 idle） */
const POSE_KEY: Record<HandPose, MessageKey> = {
  OPEN: "pose.OPEN",
  FIST: "pose.FIST",
  POINT: "pose.POINT",
  OTHER: "pose.OTHER",
  NONE: "pose.NONE",
};

/** 预览里高亮的 5 个指尖与对应的手指名 */
const FINGERTIPS: ReadonlyArray<readonly [number, FingerName]> = [
  [4, "thumb"],
  [8, "index"],
  [12, "middle"],
  [16, "ring"],
  [20, "pinky"],
];

function SpeedSlider({ speed, onChange, label }: {
  speed: number;
  onChange: (speed: number) => void;
  label: string;
}) {
  const display = `${speed.toFixed(1)}×`;
  return (
    <label>
      {label}
      <span aria-hidden="true">{display}</span>
      <input
        type="range"
        min={0}
        max={2}
        step={0.1}
        value={speed}
        aria-valuetext={display}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

function SpeedControls({ bus }: { bus: GestureBus }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [speeds, setSpeeds] = useState(() => ({
    spinMultiplier: bus.spinMultiplier,
    galleryMultiplier: bus.galleryMultiplier,
  }));
  function applySpeeds(next: typeof speeds) {
    Object.assign(bus, next);
    setSpeeds(next);
  }

  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={root} className="relative col-span-2 flex justify-end">
      <button
        ref={trigger}
        type="button"
        className={`${iconBase} ${iconDefault} aria-expanded:border-gold/50 aria-expanded:text-gold`}
        aria-label={t("hud.speed")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <path d="M3 18a10 10 0 1 1 18 0M12 14l5-5M5 12h1m6-7v1m6 6h1" />
          <circle cx="12" cy="14" r="1.5" />
        </svg>
      </button>
      {open && (
        <div className="speed-controls backdrop-blur-md" role="group" aria-label={t("hud.speed")}>
          <SpeedSlider
            label={t("hud.rotationSpeed")}
            speed={speeds.spinMultiplier}
            onChange={(spinMultiplier) => applySpeeds({ ...speeds, spinMultiplier })}
          />
          <SpeedSlider
            label={t("hud.gallerySpeed")}
            speed={speeds.galleryMultiplier}
            onChange={(galleryMultiplier) => applySpeeds({ ...speeds, galleryMultiplier })}
          />
          <button
            type="button"
            className="min-h-8 self-center justify-self-end whitespace-nowrap rounded-full border border-white/20 px-3 text-white/80 transition hover:border-gold/50 hover:text-gold"
            onClick={() => applySpeeds(DEFAULT_SPEEDS)}
          >
            {t("hud.resetSpeed")}
          </button>
        </div>
      )}
    </div>
  );
}

export default function GestureOverlay({
  input,
  onPerformance,
  rendererRef,
  invalid,
  reduced,
  bus,
  cards,
  onFiles,
  onRemoveCard,
  onClearCards,
}: Props) {
  const { t } = useI18n();
  const hasPhotos = cards.some((card) => !!card.photo);
  const [gallery, setGallery] = useState(false);
  function selectView(next: ViewPose) {
    input.select(next, bus.pose);
    setGallery(next === "FIST");
  }

  const [showVideo, setShowVideo] = useState(false);
  const [showPoster, setShowPoster] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCam, setShowCam] = useState(false);
  const [status, setStatus] = useState<HandStatus>(bus.status);
  const [message, setMessage] = useState<MessageDescriptor | null>(bus.message);
  const [progress, setProgress] = useState<number | null>(bus.progress);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [handPresent, setHandPresent] = useState(false);
  const [pose, setPose] = useState<HandPose>("NONE");
  /** 昵称（可为空串）；null 表示还没读到（SSR 兜底） */
  const [nickname, setNickname] = useState<string | null>(readNickname);
  /** 「指引」卡里昵称输入框的草稿值（卡片打开时同步为当前昵称） */
  const [nameDraft, setNameDraft] = useState("");

  const fileRef = useRef<HTMLInputElement>(null);
  const camBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /* ---------------- 昵称：指引、品牌区和海报共享 ----------------
     正常路径已在 useState 初始化时读到；这里只兜底 SSR / 极端情况 */
  useEffect(() => {
    if (nickname !== null) return;
    setNickname(readNickname() ?? "");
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

  /* ---------------- 指引卡：首次进入自动弹一次 ---------------- */
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (showSettings || showPoster || showVideo) return;
    try {
      if (localStorage.getItem(GUIDE_KEY)) return;
    } catch {
      // 存储不可用时仍允许从工具栏手动打开。
      return;
    }
    const timer = window.setTimeout(() => setShowSettings(true), reduced ? 900 : 3300);
    return () => window.clearTimeout(timer);
  }, [showSettings, showPoster, showVideo, reduced]);

  /* 打开指引卡时，把昵称输入框同步成当前值 */
  useEffect(() => {
    if (!showSettings) return;
    setNameDraft(nickname ?? "");
  }, [showSettings, nickname]);

  /** 关掉指引卡（点外部 / 按 Esc / 保存后 / 底部按钮都走这里），顺手记下"已看过" */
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

  /** 电脑端 Esc 关闭指引卡 */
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

  /** 指引卡里保存昵称（空串也算有效值：等于"不要昵称"），保存后直接关卡片 */
  const saveNameFromSettings = useCallback(() => {
    saveNickname(nameDraft);
    closeSettings();
  }, [nameDraft, saveNickname, closeSettings]);

  /* ---------------- 低频同步 bus 状态 ---------------- */
  useEffect(() => {
    const id = window.setInterval(() => {
      setStatus((prev) => (prev === bus.status ? prev : bus.status));
      setMessage((prev) => (sameMessage(prev, bus.message) ? prev : bus.message));
      setProgress((prev) => (prev === bus.progress ? prev : bus.progress));
      setVideoEl((prev) => (prev === bus.videoEl ? prev : bus.videoEl));
      setHandPresent((prev) => {
        const next = bus.handPresentRef.current;
        return prev === next ? prev : next;
      });
      setGallery(input.pose === "FIST");
      setPose((prev) => (prev === bus.pose ? prev : bus.pose));
    }, 320);
    return () => window.clearInterval(id);
  }, [bus, input]);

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

  // 仅在推理结果或预览尺寸变化时绘制。
  useEffect(() => {
    const canvas = canvasRef.current;
    const box = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!showCam || !canvas || !box || !ctx) return;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const lm = bus.landmarks;
      if (!lm || lm.length < 21) return;

      const px = (p: { x: number }) => (1 - p.x) * w; // 与镜像预览对齐
      const py = (p: { y: number }) => p.y * h;

      ctx.lineWidth = 1;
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
        ctx.arc(px(lm[i]), py(lm[i]), isKey ? 2.2 : 1.2, 0, Math.PI * 2);
        ctx.fillStyle = isKey ? "#ffffff" : "rgba(255,255,255,0.7)";
        ctx.fill();
      }

      // 五指指尖按伸直 / 弯曲着色：伸直的指头亮金，弯曲的暗灰
      for (const [index, name] of FINGERTIPS) {
        const point = lm[index];
        if (!point) continue;
        const extended = bus.fingerPhases[name] === "extended";
        ctx.beginPath();
        ctx.arc(px(point), py(point), extended ? 2.6 : 1.5, 0, Math.PI * 2);
        ctx.fillStyle = extended ? "#F5C542" : "rgba(255,255,255,0.35)";
        ctx.fill();
      }
    };
    const observer = new ResizeObserver(([entry]) => {
      w = entry.contentRect.width;
      h = entry.contentRect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      draw();
    });
    observer.observe(box);
    bus.drawPreview = draw;
    return () => {
      observer.disconnect();
      delete bus.drawPreview;
    };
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
  /** 运行时消息按当前语言渲染；bus 里只有键，所以切语言会立刻跟着变 */
  const messageText = message ? t(message.key, message.params) : "";

  return (
    <>
      {/* 只让 HUD 自身接收指针事件，避免抢占场景拖拽 */}
      <div className="scene-hud pointer-events-none absolute inset-0 z-20 select-none">
        <BrandMark name={nickname ?? ""} onSave={saveNickname} />

        {/* ---------------- 右上：语言切换 + 工具栏 ----------------
            窄屏竖向每行两个图标，避开品牌；横屏排成一行，给摄像头预览留空间。 */}
        <div
          className="scene-tools pointer-events-auto absolute z-20 right-5 top-5 flex flex-col items-end gap-2 md:right-7 md:top-7 min-[880px]:flex-row min-[880px]:items-center min-[880px]:gap-2.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <LanguageSwitch />

          <span
            aria-hidden="true"
            className="hidden h-4 w-px bg-white/12 min-[880px]:block"
          />

          <div className="grid grid-cols-2 gap-2 md:flex landscape:flex">
            <IconButton
              label={showCam ? t("hud.camera.hide") : t("hud.camera.show")}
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

            <IconButton
              label={t("hud.guide")}
              onClick={() => setShowSettings(true)}
            >
              <GearIcon />
            </IconButton>

            <IconLink href="https://github.com/Luvisdaisy/gesture-christmas-tree" label={t("hud.github")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .3a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.24c-3.34.73-4.04-1.42-4.04-1.42-.55-1.39-1.34-1.76-1.34-1.76-1.09-.74.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.49.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.8 5.62-5.48 5.92.43.38.82 1.11.82 2.24v3.3c0 .32.22.7.83.58A12 12 0 0 0 12 .3Z" />
              </svg>
            </IconLink>
            <IconLink href="https://haotiantzz.me/" label={t("hud.homepage")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z" />
              </svg>
            </IconLink>

            <SpeedControls bus={bus} />

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={onFileChange}
            />
          </div>
        </div>

        {/* ---------------- 右下：摄像头预览（默认不存在） ---------------- */}
        {showCam && (
          <div
            className="camera-preview pointer-events-auto animate-rise-in overflow-hidden rounded-xl border border-white/20 bg-black/70 backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[4/3] w-full bg-black">
              <div ref={camBox} className="absolute inset-0" />
              <canvas
                ref={canvasRef}
                className="absolute inset-0 h-full w-full"
              />
              {status === "running" ? (
                <div title={t(STATUS_KEY.running)} className="absolute left-1 top-1 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-1 text-[10px] text-white/90">
                  <span className={`h-1 w-1 rounded-full ${handPresent ? "bg-gold" : "bg-white/50"}`} />
                  {handPresent ? t(POSE_KEY[pose]) : t(POSE_KEY.NONE)}
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center px-1 pt-6 text-center text-[11px] text-white/80">
                  {t(STATUS_KEY[status])}
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowCam(false)}
                aria-label={t("hud.hidePreview")}
                className="absolute right-0.5 top-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white/80 transition hover:text-white"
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
            <button
              type="button"
              onClick={() => {
                bus.stop();
                setShowCam(false);
                setStatus("idle");
              }}
              className="block h-7 w-full text-[11px] text-white/80 transition hover:text-gold"
            >
              {t("hud.closeCamera")}
            </button>
          </div>
        )}

        {status === "running" && handPresent && !showCam &&
          (pose === "OPEN" || pose === "POINT" || pose === "FIST") && (
            <div key={pose} className="pose-feedback">{t(POSE_KEY[pose])}</div>
          )}

        {/* 上传和照片缩略图 */}
        <div
          className={`photo-tray pointer-events-auto flex flex-col gap-3 ${cards.length ? "" : "is-empty"}`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {invalid && !showPoster && (
            <p role="status" className="text-center text-xs text-[#fff3d8]">{t("poster.invalid")}</p>
          )}
          {cards.length > 0 && (
            <div className="flex items-center gap-3">
              {hasPhotos && (
                <div className="view-switch" role="group" aria-label={t("hud.view")}>
                  <button type="button" aria-pressed={!gallery} onClick={() => selectView("OPEN")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 2 5 11h3l-5 7h18l-5-7h3L12 2ZM12 18v4" />
                    </svg>
                    {t("hud.tree")}
                  </button>
                  <button type="button" aria-pressed={gallery} onClick={() => selectView("FIST")}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                      <rect x="6" y="5" width="12" height="14" rx="2" />
                      <path d="M2 7v10M22 7v10" />
                    </svg>
                    {t("hud.gallery")}
                  </button>
                </div>
              )}
              <div className="photo-strip flex items-center gap-1.5">
                {cards.map((c) => (
                  <div
                    key={c.id}
                    className="group relative grid h-10 w-10 shrink-0 place-items-center"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={c.photo?.thumbnail}
                      alt={c.photo ? c.name : ""}
                      className="h-full w-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => onRemoveCard(c.id)}
                      aria-label={t("hud.removePhoto", { name: c.name })}
                      className="remove-photo absolute inset-0 flex items-center justify-center bg-black/65 text-[13px] leading-none text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="tray-actions flex items-center gap-2">
            <button
              type="button"
              onClick={pickFiles}
              className="photo-upload"
              disabled={cards.length >= MAX_CARDS}
            >
              {cards.length < MAX_CARDS && <PlusIcon />}
              {cards.length
                ? t("hud.selectedCount", { count: cards.length, max: MAX_CARDS })
                : t("hud.upload")}
            </button>

            {cards.length > 0 && (
              <button type="button" className="photo-upload poster-trigger" onClick={() => setShowPoster(true)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="2" width="16" height="20" rx="2" />
                  <path d="M4 17l5-5 4 4 3-3 4 4M15 6v4M13 8h4" />
                </svg>
                {t("poster.open")}
              </button>
            )}
            {hasPhotos && (
              <button type="button" className="photo-upload video-trigger" onClick={() => setShowVideo(true)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="5" width="14" height="14" rx="3" />
                  <path d="m16 10 6-4v12l-6-4z" />
                </svg>
                {t("video.open")}
              </button>
            )}
            {cards.length > 0 && (
              <button type="button" onClick={onClearCards} className="whitespace-nowrap px-1.5 py-2 text-xs text-white/65 transition hover:text-white">
                {t("hud.clear")}
              </button>
            )}
          </div>
        </div>

        {/* ---------------- 加载中：不挡场景，只报进度 ----------------
            模型没准备好之前，树 / 拖拽 / 上传照片都照常可用，
            所以这里只是一个小卡片，不遮罩、不锁交互。 */}
        {status === "loading" && (
          <div
            className="gesture-notice pointer-events-auto flex w-full max-w-[360px] animate-fade-in flex-col gap-2 rounded-2xl border border-white/10 bg-black/55 px-4 py-3 backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse-dot rounded-full bg-gold" />
              <span className="flex-1 truncate text-[11px] text-white/65">
                {messageText || t(STATUS_KEY.loading)}
              </span>
              <button
                type="button"
                onClick={() => bus.stop()}
                className="shrink-0 text-[10.5px] text-white/35 underline decoration-white/20 underline-offset-2 transition hover:text-white/70"
              >
                {t("hud.cancel")}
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
              {t("hud.loadingHint")}
            </p>
          </div>
        )}

        {/* ---------------- 失败提示：说清楚 + 给重试 ---------------- */}
        {needsAttention && (
          <div
            className="gesture-notice pointer-events-auto flex w-full max-w-[400px] animate-fade-in flex-col gap-2.5 rounded-2xl border border-red-400/25 bg-[#1a0d0d]/85 px-4 py-3 backdrop-blur-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p className="text-[11px] leading-[1.6] text-red-200/85">
              {messageText || t(STATUS_KEY.error)}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void bus.start()}
                className="shrink-0 whitespace-nowrap rounded-full border border-gold/40 bg-gold/10 px-3.5 py-1.5 text-[11px] tracking-[0.06em] text-gold/90 transition hover:border-gold/70 hover:bg-gold/20"
              >
                {t("hud.retry")}
              </button>
              <span className="text-[10px] leading-[1.5] text-white/30">
                {status === "denied" ? t("hud.deniedHint") : t("hud.errorHint")}
              </span>
            </div>
          </div>
        )}
      </div>

      {showVideo && hasPhotos && (
        <Suspense fallback={null}>
          <VideoDialog
            bus={bus}
            rendererRef={rendererRef}
            nickname={nickname?.trim() ?? ""}
            onPerformance={onPerformance}
            onClose={() => setShowVideo(false)}
          />
        </Suspense>
      )}

      {showPoster && (
        <PosterDialog
          rendererRef={rendererRef}
          invalid={invalid}
          cards={cards}
          nickname={nickname ?? ""}
          onNickname={saveNickname}
          onFiles={onFiles}
          onClose={() => setShowPoster(false)}
        />
      )}

      {/* ---------------- 指引卡：玩法 + 昵称（首次进入自动弹一次）
          关闭方式：点外部 / 电脑端 Esc / 保存后自动关 / 底部按钮 ---------------- */}
      {showSettings && (
        <div
          className="guide-shade absolute inset-0 z-30 flex items-center justify-center px-5 animate-fade-in"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            // 只有点在自己（遮罩）上才关；点卡片内部由下面的 onClick 截住
            if (e.target === e.currentTarget) closeSettings();
          }}
        >
          <div
            className="guide-card w-full max-w-[394px] animate-rise-in rounded-[24px] border p-5 sm:p-7"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="flex items-center gap-2.5 text-xl tracking-wide text-[#fff0ce]">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round">
                <path d="m12 1 2.9 7.5 8.1.5-6.3 5.2 2.1 8L12 17.6l-6.8 4.6 2.1-8L1 9l8.1-.5Z" />
              </svg>
              {t("guide.title")}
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
                  placeholder={t("guide.nickname.placeholder")}
                  aria-label={t("guide.nickname.label")}
                  className="min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.04] px-3.5 py-2.5 text-[14px] text-white/90 outline-none transition placeholder:text-white/55 focus:border-gold/50"
                />
                <button
                  type="submit"
                  className="shrink-0 whitespace-nowrap rounded-full border border-gold/40 bg-gold/10 px-3.5 py-2.5 text-[11px] tracking-[0.08em] text-gold/85 transition hover:border-gold/70 hover:bg-gold/20"
                >
                  {t("guide.nickname.save")}
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] leading-[1.6] text-white/60">
                <span className="min-w-0">{t("guide.nickname.hint")}</span>
                <span className="shrink-0 tabular-nums">
                  {nameDraft.length}/{NICK_MAX}
                </span>
              </div>
            </form>

            {/* 玩法 */}
            <ul className="mt-4 list-disc space-y-2 border-t border-white/10 pl-[18px] pt-4 text-[13px] leading-[1.65] text-white/85 marker:text-gold">
              <li>{t("guide.rule.open")}</li>
              <li>{t("guide.rule.fist")}</li>
              <li>{t("guide.rule.point")}</li>
            </ul>

            <ul className="mt-4 space-y-2 border-t border-white/10 pt-4 text-[13px] leading-[1.6] text-white/85">
              <li><strong className="mr-1 font-medium text-[#f5d697]">{t("hud.view")}</strong> {t("guide.manual")}</li>
              <li><strong className="mr-1 font-medium text-[#f5d697]">{t("poster.open")}</strong> {t("guide.poster")}</li>
              <li><strong className="mr-1 font-medium text-[#f5d697]">{t("video.open")}</strong> {t("guide.video")}</li>
            </ul>

            <p className="mt-3 text-xs leading-relaxed text-white/65">
              {t("guide.privacy")}
            </p>

            <div className="mt-6 flex items-center gap-3">
              {status === "running" ? (
                <button
                  type="button"
                  onClick={() => dismissSettings(false)}
                  className="flex-1 rounded-full bg-[#f5d697] px-4 py-2.5 text-[13px] font-medium tracking-wide text-[#1a1204] transition hover:bg-[#fff3d8]"
                >
                  {t("guide.done")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => dismissSettings(true)}
                    className="flex-1 rounded-full bg-[#f5d697] px-4 py-2.5 text-[13px] font-medium tracking-wide text-[#1a1204] transition hover:bg-[#fff3d8]"
                  >
                    {t("guide.enable")}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissSettings(false)}
                    className="shrink-0 whitespace-nowrap rounded-full border border-white/12 px-4 py-2.5 text-[12px] tracking-[0.06em] text-white/75 transition hover:border-white/40 hover:text-white"
                  >
                    {t("guide.later")}
                  </button>
                </>
              )}
            </div>

            {/* 首次开启要下 11MB 模型：先说清楚，别让用户以为卡死了 */}
            {status !== "running" && (
              <p className="mt-3 text-center text-[11px] leading-[1.7] text-white/60">
                {t("guide.downloadNote")}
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

const iconBase = "relative flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition";
const iconDefault = "border-white/20 bg-white/[0.055] text-white/85 hover:border-gold/60 hover:text-gold";

function IconLink({ href, label, children }: { href: string; label: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      className={`${iconBase} ${iconDefault} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--champagne)]`}
    >
      {children}
    </a>
  );
}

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
      className={`${iconBase} ${active ? "border-gold/45 bg-gold/10 text-gold" : iconDefault}`}
    >
      {children}
    </button>
  );
}

function CameraIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[18px] w-[18px]"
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
      className="h-[18px] w-[18px]"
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
      className="h-[18px] w-[18px]"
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
