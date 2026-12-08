/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  /**
   * 产物目录默认仍然是 `.next`（Vercel / 部署侧不用改）。
   * 想同时开 dev 和跑一次构建时，用 `NEXT_DIST_DIR=.next-build npm run build`：
   * 两套产物分开，`next build` 不会把 dev 正在读的 .next 覆盖掉
   * （覆盖会导致 "webpack_modules[moduleId] is not a function" 之类的 chunk 错乱）。
   */
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // MediaPipe 的 WASM / 模型文件走 public/ 静态资源（同源，见 lib/gestureAssets），
  // 不做任何 @mediapipe/tasks-vision 的服务端打包配置，避免 WASM 进入
  // Serverless Function trace 而触发 Vercel 50MB 限制。
  //
  // 这两个目录是"大文件 + 内容不变"：默认 public/ 的响应头是 max-age=0，
  // 等于每次回访都重新校验 / 重新下载 11MB，所以要显式给缓存。
  //
  // 但**不要**用 `immutable` / 一年 TTL：资源目录带版本号且确定不换版本，
  // immutable 的唯一作用就是"这一年别回来问我"，代价是 11MB（br 传输后
  // 体积）常驻用户磁盘、永不失效。
  //
  // 这里给 30 天。手势资源已改成**用户点击才下载**（不再首屏预热），
  // 下载人群只是少数，缓存一个月能省掉这些人的重复下载；
  // - 30 天内回访：直接命中磁盘缓存，零请求、零流量；
  // - 30 天后：条目变 stale，浏览器配额清理时会优先淘汰它，不会长期赖着；
  //   再次使用手势时重新下载（注意：这是"允许回收"，不是"保证立刻删"）。
  // 想让回收更积极就调小 max-age，代价是手势用户重下 11MB 的频率变高。
  async headers() {
    const assetCache = [
      {
        key: "Cache-Control",
        value: "public, max-age=2592000", // 30 天
      },
    ];
    return [
      { source: "/wasm/:path*", headers: assetCache },
      { source: "/models/:path*", headers: assetCache },
    ];
  },
  images: {
    // 本项目不使用 next/image（图片全部走 objectURL + WebGL 贴图）
    unoptimized: true,
  },
};

export default nextConfig;
