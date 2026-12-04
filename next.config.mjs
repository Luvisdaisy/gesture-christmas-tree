/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // MediaPipe 的 WASM / 模型文件通过 CDN 或 public/ 静态资源加载，
  // 不做任何 @mediapipe/tasks-vision 的服务端打包配置，避免 WASM 进入
  // Serverless Function trace 而触发 Vercel 50MB 限制。
  images: {
    // 本项目不使用 next/image（图片全部走 objectURL + WebGL 贴图）
    unoptimized: true,
  },
};

export default nextConfig;
