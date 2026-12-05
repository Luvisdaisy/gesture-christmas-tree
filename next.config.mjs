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
  // MediaPipe 的 WASM / 模型文件通过 CDN 或 public/ 静态资源加载，
  // 不做任何 @mediapipe/tasks-vision 的服务端打包配置，避免 WASM 进入
  // Serverless Function trace 而触发 Vercel 50MB 限制。
  images: {
    // 本项目不使用 next/image（图片全部走 objectURL + WebGL 贴图）
    unoptimized: true,
  },
};

export default nextConfig;
