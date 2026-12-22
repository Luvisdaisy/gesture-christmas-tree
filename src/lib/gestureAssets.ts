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
 * JS / WASM 仍直接预热 HTTP 缓存。模型按块校验后交给 MediaPipe。
 *
 * 换 @mediapipe/tasks-vision 版本时要同步：
 * 1. `public/wasm/<新版本>/` 放新版的 `vision_wasm_internal.{js,wasm}`
 * 2. 改下面的 `MP_VERSION`
 * 目录带版本号是故意的：缓存不可按 URL 刷新，换版本必须换 URL。
 */

// 两种推理路径共用同一份 ESM，?url 只取地址，首屏不执行也不下载。
import visionUrl from "@mediapipe/tasks-vision?url";
import { downloadHandModel, MODEL_BYTES } from "./handModel";
export { visionUrl };

/** 与 package.json 中 @mediapipe/tasks-vision 版本保持一致 */
export const MP_VERSION = "1.3.0";

/** 自托管优先，CDN 只作为兜底（部署时漏拷 public/ 也不至于完全不可用） */
export const WASM_SOURCES = [
  `/wasm/${MP_VERSION}`,
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`,
] as const;

const PRELOAD_URLS = [
  visionUrl,
  `${WASM_SOURCES[0]}/vision_wasm_internal.js`,
  `${WASM_SOURCES[0]}/vision_wasm_internal.wasm`,
];

// 进度按解压后的字节数计算，未知大小的 vision 模块不计入。
const WASM_BYTES = 336_957 + 14_936_533;
let warmed = false;

async function warm(url: string, signal: AbortSignal, onBytes: (bytes: number) => void) {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) });
    if (!res.ok) {
      await res.body?.cancel();
      return false;
    }
    // 整份响应读完后才上报，避免中途失败的流虚增进度。
    let bytes = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
      }
    } else {
      bytes = (await res.arrayBuffer()).byteLength;
    }
    if (url !== visionUrl) onBytes(bytes);
    return true;
  } catch {
    // JS / WASM 预热失败仍允许原有 MediaPipe 初始化与 CDN 回退。
    return false;
  }
}

// 进度属于本次启动。旧会话的取消或迟到响应不能覆盖新会话。
export async function preloadGestureAssets(signal: AbortSignal, report: (p: number) => void) {
  let wasmBytes = warmed ? WASM_BYTES : 0;
  let modelBytes = 0;
  const progress = () => {
    if (!signal.aborted) report((Math.min(wasmBytes, WASM_BYTES) + modelBytes) / (WASM_BYTES + MODEL_BYTES));
  };
  const preload = warmed ? [] : PRELOAD_URLS.map((url) => warm(url, signal, (count) => {
    wasmBytes += count;
    progress();
  }));
  const [model, results] = await Promise.all([
    downloadHandModel(signal, (count) => {
      modelBytes = count;
      progress();
    }),
    Promise.all(preload),
  ]);
  signal.throwIfAborted();
  if (results.every(Boolean)) warmed = true;
  return model;
}
