import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import react from "@astrojs/react";

/**
 * Astro 静态站：整个场景是一块 React island（client:only），
 * 页面本身没有任何服务端渲染需求，产出纯静态文件，可丢到任意 CDN。
 *
 * 与之配套的部署配置见 vercel.json（wasm / 模型目录的 30 天缓存，
 * 原来是 next.config.mjs 的 headers()）。
 */
export default defineConfig({
  output: "static",
  integrations: [react()],
  vite: {
    resolve: {
      // 与 tsconfig.json 的 paths 保持一致：@/* → src/*
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
  },
});
