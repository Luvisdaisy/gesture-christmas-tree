"use client";

/**
 * lib/gestureAssets.ts
 * ------------------------------------------------------------------
 * 手势引擎的静态资源地址 + 首屏预热 + 进度上报。
 *
 * 为什么自托管（`public/wasm` + `public/models`）：
 * 首访要下 ~11MB（wasm 3.25MB br + 模型 7.46MB）。走 jsDelivr / Google
 * 存储等于跨境拉大文件，弱网下能拖到 40–90s，用户看到的就是"手势初始化
 * 失败"。放同源之后走的是站点自己的 CDN，且能被长缓存住（见 next.config.mjs
 * 的 `Cache-Control`：7 天，不用 immutable），第二个访客基本 0 等待。
 *
 * 换 @mediapipe/tasks-vision 版本时要同步：
 * 1. `public/wasm/<新版本>/` 放新版的 `vision_wasm_internal.{js,wasm}`
 * 2. 改下面的 `MP_VERSION`
 * 目录带版本号是故意的：缓存不可按 URL 刷新，换版本必须换 URL。
 */

/** 与 package.json 中 @mediapipe/tasks-vision 版本保持一致 */
export const MP_VERSION = "1.3.0";

/** 自托管优先，CDN 只作为兜底（部署时漏拷 public/ 也不至于完全不可用） */
export const WASM_SOURCES = [
  `/wasm/${MP_VERSION}`,
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`,
] as const;

export const MODEL_SOURCES = [
  "/models/hand_landmarker-float16-1.task",
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
] as const;

/**
 * 预热顺序 = 真实加载顺序：wasm loader js → wasm 二进制 → 模型。
 * 只预热自托管那一份；兜底源是异常路径，不值得提前占带宽。
 */
const PRELOAD_URLS: readonly string[] = [
  `${WASM_SOURCES[0]}/vision_wasm_internal.js`,
  `${WASM_SOURCES[0]}/vision_wasm_internal.wasm`,
  MODEL_SOURCES[0],
];

/**
 * 三个文件解码后的字节数（≈22MB），只用于算百分比。
 * 读流拿到的是解压后的数据，所以这里也必须用未压缩体积，否则压缩传输时
 * 进度会直接冲到 100%。
 */
const EXPECTED_BYTES = 336_957 + 14_936_533 + 7_819_105;

/** 单个文件的下载超时：卡住就放弃预热，别让请求永远挂着 */
const FETCH_TIMEOUT_MS = 45_000;

let prefetchPromise: Promise<void> | null = null;
let scheduled = false;
let loadedBytes = 0;

/** 省流量模式 / 2G 网络下不抢带宽，用户点了按钮再下 */
function shouldSkipPrefetch(): boolean {
  if (typeof navigator === "undefined") return true;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (conn?.saveData) return true;
  return conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g";
}

/**
 * 预热进度 0..1；`null` 表示"没有可用的进度信息"
 * （没预热 / 已下完 / 被跳过 / 走了 CDN 兜底）。
 */
export function getPrefetchProgress(): number | null {
  if (!prefetchPromise || loadedBytes >= EXPECTED_BYTES) return null;
  return Math.max(0, Math.min(1, loadedBytes / EXPECTED_BYTES));
}

/** 把 body 读完（并丢掉），浏览器才会把整份响应写进 HTTP 缓存 */
async function drain(res: Response): Promise<void> {
  if (!res.body) {
    await res.arrayBuffer();
    return;
  }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) loadedBytes += value.byteLength;
  }
}

async function runPrefetch(): Promise<void> {
  for (const url of PRELOAD_URLS) {
    try {
      const res = await fetch(url, {
        cache: "default",
        credentials: "same-origin",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return;
      await drain(res);
    } catch {
      // 任何一个失败就整体放弃：点击时还有完整的兜底链路
      return;
    }
  }
}

/**
 * 首屏预热：空闲时把 wasm / 模型灌进 HTTP 缓存。
 * 幂等，重复调用无副作用；不阻塞渲染，失败静默（不影响任何现有功能）。
 */
export function preloadGestureAssets(): void {
  if (scheduled || prefetchPromise) return;
  if (shouldSkipPrefetch()) return;
  scheduled = true;

  const kick = () => {
    prefetchPromise = runPrefetch().catch(() => {});
  };

  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;

  if (typeof ric === "function") ric(kick, { timeout: 3000 });
  else window.setTimeout(kick, 1200);
}

/**
 * 点击"开启手势控制"时先等预热落地。
 * 否则 MediaPipe 会为同一个 URL 再发一次请求，白白多下一遍 11MB。
 * 超时兜底：预热卡住也不能把启动卡死。
 */
export async function waitForPrefetch(timeoutMs = 60_000): Promise<void> {
  const p = prefetchPromise;
  if (!p) return;
  await Promise.race([
    p,
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, timeoutMs);
    }),
  ]);
}
