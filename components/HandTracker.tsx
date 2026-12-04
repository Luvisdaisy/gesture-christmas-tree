"use client";

/**
 * HandTracker.tsx
 * ------------------------------------------------------------------
 * 无 UI 的挂载点：只负责把手势引擎接到 bus 上。
 * 摄像头 <video> 由引擎自己创建并挂在视口外，默认完全不可见
 * （预览必须由用户主动点开，见 GestureOverlay）。
 */

import { useEffect } from "react";
import { useHandGestures, type GestureBus } from "@/hooks/useHandGestures";

export default function HandTracker({ bus }: { bus: GestureBus }) {
  useHandGestures(bus);

  // 仅开发环境：把 bus 挂到 window 上，方便无摄像头时用控制台注入手势数据做验收
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as Record<string, unknown>).__gestureBus = bus;
  }, [bus]);

  // 绝不渲染摄像头画面：一行 DOM 都没有
  return null;
}
