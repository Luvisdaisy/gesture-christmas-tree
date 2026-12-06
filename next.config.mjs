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
  // 这两个目录是"大文件 + 内容不变"，必须长缓存：默认 public/ 的响应头是
  // max-age=0，等于每次回访都重新校验 / 重新下载 11MB。
  // 文件名 / 目录带版本号，所以 immutable 是安全的（换版本必须换 URL）。
  async headers() {
    const immutable = [
      { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
    ];
    return [
      { source: "/wasm/:path*", headers: immutable },
      { source: "/models/:path*", headers: immutable },
    ];
  },
  images: {
    // 本项目不使用 next/image（图片全部走 objectURL + WebGL 贴图）
    unoptimized: true,
  },
};

export default nextConfig;
