import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "手势光影圣诞树 · Gesture Christmas Tree",
  description:
    "45,000 粒子的 3D 光影圣诞树，用手捏合与移动控制旋转，上传照片变成环绕树身的拍立得卡片。",
  applicationName: "Gesture Christmas Tree",
  authors: [{ name: "Gesture Christmas Tree" }],
  openGraph: {
    title: "手势光影圣诞树",
    description: "45,000 粒子 · 手势旋转 · 拍立得卡片",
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
      <body className="bg-night antialiased">{children}</body>
    </html>
  );
}
