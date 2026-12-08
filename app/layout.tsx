import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChristmasTree",
  description:
    "45,000 粒子的 3D 光影圣诞树与照片画廊：张开五指回到圣诞树，握拳让照片铺成水平画廊，只伸食指悬停即可放大查看。",
  applicationName: "Gesture Christmas Tree",
  authors: [{ name: "Gesture Christmas Tree" }],
  openGraph: {
    title: "ChristmasTree",
    description: "45,000 粒子 · 手势画廊 · 照片聚焦",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#04070A",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body className="bg-night antialiased">
        {children}
        {/* Vercel Web Analytics：自动上报 pageview，需在 Vercel 项目的
            Analytics 面板里开启 Web Analytics 才能看到数据 */}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
