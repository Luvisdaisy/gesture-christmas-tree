/**
 * lib/gestureAssets.ts
 * ------------------------------------------------------------------
 * 手势引擎的静态资源地址 + 按需下载 + 进度上报。
 *
 * 为什么自托管（`public/wasm` + `public/models`）：
 * 首访要下 ~11MB（wasm 3.25MB br + 模型 7.46MB）。走 jsDelivr / Google
 * 存储等于跨境拉大文件，弱网下能拖到 40–90s，用户看到的就是"手势初始化
 * 失败"。放同源之后走的是站点自己的 CDN，且能被长缓存住（见 vercel.json
 * 的 `Cache-Control`：30 天，不用 immutable）。
 *
 * 什么时候下：**只在用户主动开启手势时**（`useHandGestures.start()` 里调
 * `preloadGestureAssets()`）。这里不再做首屏空闲预热——把 11MB 发给每个只看
 * 一眼的访客，流量和用户磁盘占用都不划算（100GB/月 的额度扛不住）。
 *
 * 为什么还要这层 fetch（而不是直接让 MediaPipe 自己下）：
 * 1. 用 `AbortSignal.timeout` 兜住卡死的请求；
 * 2. 能算出进度给 UI（`getPrefetchProgress`）；
 * 3. 把响应体读干净，浏览器才会整份写进 HTTP 缓存，MediaPipe 随后对同一
 *    URL 的请求直接命中，不会重复下 11MB（配合 `waitForPrefetch`）。
 *
 * 换 @mediapipe/tasks-vision 版本时要同步：
 * 1. `public/wasm/<新版本>/` 放新版的 `vision_wasm_internal.{js,wasm}`
 * 2. 改下面的 `MP_VERSION`
 * 目录带版本号是故意的：缓存不可按 URL 刷新，换版本必须换 URL。
 */

// 两种推理路径共用同一份 ESM，?url 只取地址，首屏不执行也不下载。
import visionUrl from "@mediapipe/tasks-vision?url";
export { visionUrl };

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
 * 独立请求并行下载，等全部结束再交给 MediaPipe。
 * 只预热自托管那一份；兜底源是异常路径，不值得提前占带宽。
 */
const PRELOAD_URLS: readonly string[] = [
  visionUrl,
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

/** 单个文件的下载超时：卡住就放弃，别让请求永远挂着 */
const FETCH_TIMEOUT_MS = 45_000;

/**
 * 下载任务只跑一次：非空表示"已发起过"。
 * 成功后一直留着（避免用户反复点击时重复下载）；失败会清空，好让下一次
 * 点击能重试。
 */
let prefetchPromise: Promise<void> | null = null;
let loadedBytes = 0;

/**
 * 下载进度 0..1；`null` 表示"没有可用的进度信息"
 * （还没开始 / 已下完 / 失败后已重置 / 走了 CDN 兜底）。
 */
export function getPrefetchProgress(): number | null {
  if (!prefetchPromise || loadedBytes >= EXPECTED_BYTES) return null;
  return Math.max(0, Math.min(1, loadedBytes / EXPECTED_BYTES));
}

/** 把 body 读完（并丢掉），浏览器才会把整份响应写进 HTTP 缓存 */
async function drain(res: Response, track: boolean): Promise<void> {
  if (!res.body) {
    const bytes = await res.arrayBuffer();
    if (track) loadedBytes += bytes.byteLength;
    return;
  }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (track && value) loadedBytes += value.byteLength;
  }
}

/** @returns 所有请求是否都成功读完（任何一个失败即整体放弃） */
async function runPrefetch(): Promise<boolean> {
  const results = await Promise.all(PRELOAD_URLS.map(async (url) => {
    try {
      const res = await fetch(url, {
        cache: "default",
        credentials: "same-origin",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return false;
      await drain(res, url !== visionUrl);
      return true;
    } catch {
      // 点击时还有完整的兜底链路（MediaPipe 自己重试 / 切 CDN），这里静默
      return false;
    }
  }));
  return results.every(Boolean);
}

/**
 * 开始下载手势资源。**只应由用户主动操作触发**（开启手势控制、呼出摄像头、
 * 错误重试），这些入口最终都会走 `useHandGestures.start()`。
 *
 * - 同步设置 `prefetchPromise`，调用后立刻就能 `getPrefetchProgress()`；
 * - 幂等：下载进行中再次调用不会重复拉；
 * - 失败自动解锁：下一次点击会重试，已缓存的文件直接命中磁盘缓存。
 */
export function preloadGestureAssets(): void {
  if (prefetchPromise) return;
  loadedBytes = 0;
  prefetchPromise = runPrefetch()
    .then((ok) => {
      if (!ok) {
        prefetchPromise = null;
        loadedBytes = 0;
      }
    })
    .catch(() => {
      prefetchPromise = null;
      loadedBytes = 0;
    });
}

// 每个 fetch 已有独立超时。初始化的超时从下载结束后开始计算。
export async function waitForPrefetch(): Promise<void> {
  await prefetchPromise;
}
