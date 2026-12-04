"use client";

/**
 * useImageUpload.ts
 * ------------------------------------------------------------------
 * 文件选择 → objectURL → 卡片列表的唯一入口。
 * objectURL 的生命周期必须跟着卡片走：移除 / 清空 / 组件卸载时 revoke，
 * 否则上传几十张图后浏览器内存会一直涨（每张都是完整的解码位图）。
 */

import { useCallback, useEffect, useRef, useState } from "react";

export type CardItem = {
  id: string;
  url: string;
  name: string;
};

const MAX_CARDS = 12;

let seq = 0;
function nextId() {
  seq += 1;
  return `card-${Date.now().toString(36)}-${seq}`;
}

/** 贴图已经上传到 GPU，延迟一点 revoke，避免加载中途被回收 */
function revokeLater(url: string, delay = 1500) {
  window.setTimeout(() => URL.revokeObjectURL(url), delay);
}

export function useImageUpload(max = MAX_CARDS) {
  const [cards, setCards] = useState<CardItem[]>([]);
  const cardsRef = useRef<CardItem[]>([]);

  const commit = useCallback((next: CardItem[]) => {
    cardsRef.current = next;
    setCards(next);
  }, []);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const list = Array.from(files).filter(
        (f) => f.type.startsWith("image/") && f.size <= 20 * 1024 * 1024,
      );
      if (!list.length) return 0;

      const current = cardsRef.current;
      const room = Math.max(0, max - current.length);
      const accepted = list.slice(0, room);
      if (!accepted.length) return 0;

      const added: CardItem[] = accepted.map((file) => ({
        id: nextId(),
        url: URL.createObjectURL(file),
        name: file.name,
      }));
      commit([...current, ...added]);
      return added.length;
    },
    [commit, max],
  );

  const removeCard = useCallback(
    (id: string) => {
      const target = cardsRef.current.find((c) => c.id === id);
      if (!target) return;
      revokeLater(target.url);
      commit(cardsRef.current.filter((c) => c.id !== id));
    },
    [commit],
  );

  const clear = useCallback(() => {
    cardsRef.current.forEach((c) => revokeLater(c.url));
    commit([]);
  }, [commit]);

  // 卸载时兜底回收
  useEffect(() => {
    return () => {
      // 卸载时把所有还活着的 objectURL 回收掉
      cardsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    };
  }, []);

  return { cards, addFiles, removeCard, clear, max };
}
