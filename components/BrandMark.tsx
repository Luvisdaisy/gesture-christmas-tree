"use client";

/**
 * BrandMark.tsx
 * ------------------------------------------------------------------
 * 左上角品牌区：花字 "Merry Christmas" + 昵称（可编辑、可留空）。
 *
 * - 层级：花字是主标题（字号最大），昵称是副标题（白色、字号明显更小）。
 * - 字体：只作用于这块 UI，用本地字体文件（next/font/local，构建期自托管）：
 *   花字 Lugrasimo；昵称 ZCOOL KuaiLe（站酷快乐体，中英文同一字族）。
 *   两者均为 SIL OFL 授权，许可证放在 app/fonts/ 下。
 *   注意：不再用 next/font/google —— 构建期不需要联网抓 Google Fonts。
 * - 未填昵称时不显示任何东西（没有占位、没有 "+"），昵称改到右上角「设置」里维护；
 *   有昵称时点一下仍可就地改。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import localFont from "next/font/local";

/** 花字 "Merry Christmas"：Lugrasimo（手写感花体，只覆盖拉丁字母） */
export const brandScriptFont = localFont({
  src: "../app/fonts/Lugrasimo-Regular.woff2",
  weight: "400",
  style: "normal",
  display: "swap",
  preload: true,
  fallback: ["system-ui", "sans-serif"],
});

/**
 * 昵称字体：ZCOOL KuaiLe（站酷快乐体）
 * - 中英文同一字族，中文昵称不会掉回系统黑体。
 * - 单文件 851KB（7053 字形，无 unicode-range 分片），所以不预加载：
 *   只有真的渲染了昵称文字才会去取，空昵称不发请求。
 */
export const brandNameFont = localFont({
  src: "../app/fonts/ZCOOLKuaiLe-Regular.woff2",
  weight: "400",
  style: "normal",
  display: "swap",
  preload: false,
  fallback: ["PingFang SC", "Microsoft YaHei", "system-ui", "sans-serif"],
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
          /* 昵称为空：什么都不显示（不留占位、不显示 "+"），改到右上角「设置」里填 */
          null
        )}
      </div>
    </div>
  );
}
