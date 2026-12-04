"use client";

/**
 * BrandMark.tsx
 * ------------------------------------------------------------------
 * 左上角品牌区：花字 "Merry Christmas" + 可编辑的用户名称。
 *
 * - 名称点击即编辑（回车 / 失焦保存，Esc 取消），localStorage 持久化；
 *   localStorage 不可用（隐私模式）时静默降级为仅本会话生效。
 * - 花字用 next/font 的 Great Vibes（构建期抓取并自托管，Vercel 上不依赖
 *   运行时访问 Google Fonts），渐变 + 投影做节日感，不引入图片资源。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Great_Vibes } from "next/font/google";

const brandScript = Great_Vibes({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

const STORAGE_KEY = "xmas-brand-name";
const DEFAULT_NAME = "Haotian";
const MAX_LEN = 20;

export default function BrandMark() {
  const [name, setName] = useState(DEFAULT_NAME);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(DEFAULT_NAME);
  const inputRef = useRef<HTMLInputElement>(null);

  // 读取持久化名称（SSR 下不执行）
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved && saved.trim()) {
        setName(saved.trim().slice(0, MAX_LEN));
        setDraft(saved.trim().slice(0, MAX_LEN));
      }
    } catch {
      /* 隐私模式 / 禁用存储：忽略，仅本会话生效 */
    }
  }, []);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  const commit = useCallback(() => {
    const next = draft.trim().slice(0, MAX_LEN) || DEFAULT_NAME;
    setName(next);
    setDraft(next);
    setEditing(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* 写不进去也不影响当前显示 */
    }
  }, [draft]);

  const cancel = useCallback(() => {
    setDraft(name);
    setEditing(false);
  }, [name]);

  return (
    <div
      className="pointer-events-auto absolute left-6 top-6 z-20 max-w-[52vw] animate-fade-in md:left-9 md:top-8"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p
        className={`${brandScript.className} brand-script whitespace-nowrap`}
        aria-label="Merry Christmas"
      >
        Merry Christmas
      </p>

      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          maxLength={MAX_LEN}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          aria-label="编辑名称"
          className="brand-name mt-0.5 w-[calc(100%-2px)] max-w-[320px] rounded-none border-0 border-b border-gold/50 bg-transparent px-0 pb-0.5 text-gold/95 outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(name);
            setEditing(true);
          }}
          title="点击修改名称"
          className="brand-name mt-0.5 block max-w-full truncate text-left transition hover:text-white"
        >
          {name}
        </button>
      )}
    </div>
  );
}
