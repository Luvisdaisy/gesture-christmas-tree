/**
 * BrandMark.tsx
 * ------------------------------------------------------------------
 * 左上角品牌区：花字 "Merry Christmas" + 昵称（可编辑、可留空）。
 *
 * - 层级：花字是主标题（字号最大），昵称是副标题（白色、字号明显更小）。
 * - 字体：只作用于这块 UI，用 public/fonts/ 下的自托管 woff2，
 *   @font-face 声明在 globals.css（原先是 next/font/local）：
 *   花字 Lugrasimo（类名 .brand-script）；昵称 ZCOOL KuaiLe（类名 .brand-name）。
 *   两者均为 SIL OFL 授权，许可证放在 public/fonts/ 下。
 * - 未填昵称时不显示任何东西（没有占位、没有 "+"），昵称改到右上角「指引」里维护；
 *   有昵称时点一下仍可就地改。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";

/** 昵称最大长度 */
export const NICK_MAX = 12;

type Props = {
  name: string;
  onSave: (value: string) => void;
};

export default function BrandMark({ name, onSave }: Props) {
  const { t } = useI18n();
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
      className="brand-mark pointer-events-auto absolute left-6 top-6 z-20 max-w-[56vw] animate-fade-in md:left-9 md:top-8"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p
        className="brand-script whitespace-nowrap"
        aria-label={t("brand.script")}
      >
        {t("brand.script")}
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
            aria-label={t("brand.inputLabel")}
            className="brand-name w-full max-w-[340px] border-b border-gold/50 bg-transparent px-0 pb-1 outline-none"
          />
        ) : name ? (
          <button
            type="button"
            onClick={() => {
              setDraft(name);
              setEditing(true);
            }}
            title={t("brand.editHint")}
            className="brand-name block max-w-full truncate text-left"
          >
            {name}
          </button>
        ) : (
          /* 昵称为空：什么都不显示（不留占位、不显示 "+"），改到右上角「指引」里填 */
          null
        )}
      </div>
    </div>
  );
}
