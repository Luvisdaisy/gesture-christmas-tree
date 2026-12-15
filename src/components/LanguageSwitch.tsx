/**
 * LanguageSwitch.tsx
 * ------------------------------------------------------------------
 * 中 / EN 分段切换器。
 *
 * - 两个选项同时可见，当前语言高亮，所以"能切什么、现在是什么"一眼看清，
 *   不依赖一个含义暧昧的地球图标。
 * - 只改 context（= localStorage + 全站文案），不触发任何场景重建。
 * - 每个按钮带 `lang`：中文标签用中文字体渲染，英文标签走拉丁字形。
 */

import { useI18n } from "@/i18n/useI18n";
import { LANGUAGES, LANG_HTML, LANG_LABEL } from "@/i18n/messages";

type Props = {
  className?: string;
};

export default function LanguageSwitch({ className = "" }: Props) {
  const { lang, setLang, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t("lang.switchLabel")}
      className={`flex shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.045] p-0.5 backdrop-blur-md ${className}`}
    >
      {LANGUAGES.map((code) => {
        const active = code === lang;
        return (
          <button
            key={code}
            type="button"
            onClick={() => setLang(code)}
            aria-pressed={active}
            lang={LANG_HTML[code]}
            title={active ? LANG_LABEL[code] : t(code === "zh" ? "lang.toZh" : "lang.toEn")}
            className={`h-8 rounded-full px-2.5 text-[11px] leading-none tracking-[0.06em] transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/70 ${
              active
                ? "bg-[#f5d697] font-medium text-[#1a1204]"
                : "text-white/75 hover:text-white"
            }`}
          >
            {LANG_LABEL[code]}
          </button>
        );
      })}
    </div>
  );
}
