/**
 * i18n/LanguageProvider.tsx
 * ------------------------------------------------------------------
 * 语言上下文：读一次 localStorage（没有就用中文），切换即写回，刷新后保持。
 *
 * 设计要点：
 * - state 初始化时同步读 localStorage，所以首帧就是用户选的语言，
 *   不会出现"先中文再跳英文"的闪烁（island 是 client:only，没有 hydration 校验）。
 * - 语言变化时顺手把 `<html lang>`、`document.title`、meta description 一起更新，
 *   这些不在 React 树里，但同样是"可见文案"。
 * - 另开 storage 事件监听：多个标签页之间切换语言也保持一致。
 * - 本文件只导出组件（hook 在 useI18n.ts、context 在 context.ts），保证 HMR 正常。
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { LanguageContext, type LanguageContextValue } from "./context";
import {
  DEFAULT_LANG,
  LANG_HTML,
  LANG_STORAGE_KEY,
  isLang,
  translate,
  type Lang,
} from "./messages";

/** 读用户上次的选择；没选过 / 值非法 / 隐私模式读不到 → 默认中文 */
function readStoredLang(): Lang {
  if (typeof window === "undefined") return DEFAULT_LANG;
  try {
    const value = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(value) ? value : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

function persistLang(lang: Lang) {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* 隐私模式下写不进去也不影响当前会话 */
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readStoredLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    persistLang(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: Lang = prev === "zh" ? "en" : "zh";
      persistLang(next);
      return next;
    });
  }, []);

  /* 语言 → 文档级元信息（<html lang> / 标题 / 描述） */
  useEffect(() => {
    const root = document.documentElement;
    root.lang = LANG_HTML[lang];
    root.dataset.lang = lang;
    document.title = translate(lang, "page.title");

    const description = document.querySelector('meta[name="description"]');
    description?.setAttribute("content", translate(lang, "page.description"));
    const ogDescription = document.querySelector(
      'meta[property="og:description"]',
    );
    ogDescription?.setAttribute(
      "content",
      translate(lang, "page.ogDescription"),
    );
  }, [lang]);

  /* 其他标签页切换语言时同步过来 */
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LANG_STORAGE_KEY) return;
      if (isLang(event.newValue)) setLangState(event.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t: (key, params) => translate(lang, key, params),
    }),
    [lang, setLang, toggleLang],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}
