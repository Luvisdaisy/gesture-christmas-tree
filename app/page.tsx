"use client";

import dynamic from "next/dynamic";

/**
 * 纯 CSR：3D 场景依赖 WebGL / 摄像头 / MediaPipe，全部在浏览器端完成。
 * next/dynamic + ssr:false 保证 HTML 里不会出现 Canvas 相关代码，
 * 也避免 Vercel 的 Serverless 层去解析 three / MediaPipe。
 */
const ChristmasTreeScene = dynamic(
  () => import("@/components/ChristmasTreeScene"),
  {
    ssr: false,
    loading: () => <BootScreen />,
  },
);

function BootScreen() {
  return (
    <div className="stage flex items-center justify-center">
      <div className="flex flex-col items-center gap-4">
        <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-gold" />
        <p className="text-[11px] uppercase tracking-[0.42em] text-white/35">
          lighting up
        </p>
      </div>
    </div>
  );
}

export default function Page() {
  return <ChristmasTreeScene />;
}
