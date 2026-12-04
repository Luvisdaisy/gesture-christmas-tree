"use client";

/**
 * BrandMark.tsx
 * ------------------------------------------------------------------
 * 左上角品牌区：花字 "Merry Christmas" + 昵称（可编辑、可留空）。
 *
 * - 层级：花字是主标题（字号最大），昵称是副标题（白色、字号明显更小）。
 * - 字体：两行都用 Google 字体（next/font 构建期自托管，不依赖本机字体）。
 *   花字 Great Vibes；昵称 Noto Sans SC —— 中英文同一字族，中英文混排也不会出现
 *   「中文黑体 + 英文手写体」的割裂感。
 * - 未填昵称时不显示任何默认名，只给一个虚线 "+" 入口。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Great_Vibes, Noto_Sans_SC } from "next/font/google";

/** 供昵称弹层复用，避免重复注册字体 */
export const brandScriptFont = Great_Vibes({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

/**
 * 昵称字体：Noto Sans SC（Google 官方中文黑体，中英文同一字族）
 * - CJK 会被 Google 拆成 100+ 个 unicode-range 分片；浏览器只请求命中字符的那几片，
 *   整个字族在产物里约 2.5MB，单个昵称实际只拉几十 KB。
 * - subsets 只声明 latin：中文分片靠 unicode-range 按需加载，不做预加载。
 */
export const brandNameFont = Noto_Sans_SC({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

/** 昵称最大长度 */
export const NICK_MAX = 12;

type Props = {
  name: string;
  onSave: (value: string) => void;
};

export default function BrandMark({ name, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(name);
  }, [name, editing]);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  const commit = useCallback(() => {
    onSave(draft.slice(0, NICK_MAX));
    setEditing(false);
  }, [draft, onSave]);

  const cancel = useCallback(() => {
    setDraft(name);
    setEditing(false);
  }, [name]);

  return (
    <div
      className="pointer-events-auto absolute left-6 top-6 z-20 max-w-[56vw] animate-fade-in md:left-9 md:top-8"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p
        className={`${brandScriptFont.className} brand-script whitespace-nowrap`}
        aria-label="Merry Christmas"
      >
        Merry Christmas
      </p>

      <div className="brand-name-row">
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            maxLength={NICK_MAX}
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
            aria-label="编辑昵称"
            className={`${brandNameFont.className} brand-name w-full max-w-[340px] border-b border-gold/50 bg-transparent px-0 pb-1 outline-none`}
          />
        ) : name ? (
          <button
            type="button"
            onClick={() => {
              setDraft(name);
              setEditing(true);
            }}
            title="点击修改昵称"
            className={`${brandNameFont.className} brand-name block max-w-full truncate text-left`}
          >
            {name}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft("");
              setEditing(true);
            }}
            aria-label="添加昵称"
            title="添加昵称"
            className="brand-add flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-gold/30 text-[20px] leading-none text-gold/45 transition hover:border-gold/60 hover:text-gold/80"
          >
            +
          </button>
        )}
      </div>
    </div>
  );
}
