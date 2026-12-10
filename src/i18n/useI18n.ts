/**
 * i18n/useI18n.ts
 * ------------------------------------------------------------------
 * 组件里取语言与翻译函数的唯一入口。
 * 脱离 <LanguageProvider> 使用属于编码错误，直接抛错（比静默回退到中文好排查）。
 */

import { useContext } from "react";
import { LanguageContext, type LanguageContextValue } from "./context";

export function useI18n(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useI18n() must be used inside <LanguageProvider>");
  }
  return ctx;
}
