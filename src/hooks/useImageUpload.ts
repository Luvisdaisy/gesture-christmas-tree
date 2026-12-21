import { useCallback, useEffect, useRef, useState } from "react";
import { preparePhoto, type PreparedPhoto } from "@/lib/composePhotoTexture";
import { MAX_CARDS, TEXTURE_HIGH, TEXTURE_LOW } from "@/lib/constants";

export type CardItem = {
  id: string;
  name: string;
  photo?: PreparedPhoto;
};

type Job = {
  id: string;
  file: File;
  size: number;
};

const MAX_DECODES = 2;

export function useImageUpload(lowResolution: boolean) {
  const [cards, setCards] = useState<CardItem[]>([]);
  const [invalid, setInvalid] = useState(false);
  // 重选时保留上次已解码的照片，直至至少一张新照片可用。
  const fallback = useRef<CardItem[]>([]);
  const cardsRef = useRef<CardItem[]>([]);
  const queue = useRef<Job[]>([]);
  const active = useRef(0);
  const nextId = useRef(0);

  const commit = useCallback((next: CardItem[]) => {
    cardsRef.current = next;
    setCards(next);
  }, []);

  const removeCard = useCallback(
    (id: string) => {
      queue.current = queue.current.filter((job) => job.id !== id);
      commit(cardsRef.current.filter((card) => card.id !== id));
    },
    [commit],
  );

  const drain = useCallback(
    function runQueue() {
      while (active.current < MAX_DECODES && queue.current.length) {
        const { id, file, size } = queue.current.shift()!;
        active.current++;
        void preparePhoto(file, size)
          .then((photo) => {
            const current = cardsRef.current;
            if (!current.some((card) => card.id === id)) return;
            fallback.current = [];
            commit(current.map((card) => (card.id === id ? { ...card, photo } : card)));
          })
          .catch(() => {
            const current = cardsRef.current;
            if (!current.some((card) => card.id === id)) return;
            setInvalid(true);
            if (current.length === 1 && fallback.current.length) {
              commit(fallback.current);
              fallback.current = [];
            } else {
              removeCard(id);
            }
          })
          .finally(() => {
            active.current--;
            runQueue();
          });
      }
    },
    [commit, removeCard],
  );

  const addFiles = useCallback(
    (files: FileList | File[], replace = false) => {
      const current = replace ? [] : cardsRef.current;
      const valid = Array.from(files).filter(
        (file) => file.type.startsWith("image/") && file.size <= 20 * 1024 * 1024,
      );
      setInvalid(valid.length !== files.length);
      const accepted = valid.slice(0, MAX_CARDS - current.length);
      if (!accepted.length) return 0;

      if (replace) {
        if (!fallback.current.length) fallback.current = cardsRef.current.filter((c) => c.photo);
        queue.current = [];
      }
      // 每批只确定一次尺寸，后续增删照片或场景降档不重建已有纹理。
      const size =
        lowResolution || current.length + accepted.length === MAX_CARDS
          ? TEXTURE_LOW
          : TEXTURE_HIGH;
      const added = accepted.map((file) => {
        const id = `card-${++nextId.current}`;
        queue.current.push({ id, file, size });
        return { id, name: file.name };
      });
      commit([...current, ...added]);
      drain();
      return added.length;
    },
    [commit, drain, lowResolution],
  );

  const clear = useCallback(() => {
    queue.current = [];
    fallback.current = [];
    setInvalid(false);
    commit([]);
  }, [commit]);

  useEffect(
    () => () => {
      queue.current = [];
      cardsRef.current = [];
    },
    [],
  );

  return { cards, invalid, addFiles, removeCard, clear };
}
