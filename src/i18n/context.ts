/**
 * i18n/context.ts
 * ------------------------------------------------------------------
 * 语言上下文的"骨架"单独放一个文件：
 * Provider（组件）和 useI18n（hook）分居两个模块，React Fast Refresh
 * 才能只热更新组件而不整页刷新 —— 同一个文件既导出组件又导出 hook 是不行的。
 */

import { createContext } from "react";
import type { Lang, MessageKey, MessageParams } from "./messages";

export type LanguageContextValue = {
  lang: Lang;
  /** 指定语言（写回 localStorage） */
  setLang: (lang: Lang) => void;
  /** 中英互换 */
  toggleLang: () => void;
  /** 取当前语言的文案，支持 `{name}` 占位符 */
  t: (key: MessageKey, params?: MessageParams) => string;
};

export const LanguageContext = createContext<LanguageContextValue | null>(null);
