import { useCallback, useEffect, useRef, useState } from "react";
import { preparePhoto, type PreparedPhoto } from "@/lib/composePhotoTexture";
import { TEXTURE_HIGH, TEXTURE_LOW } from "@/lib/constants";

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

const MAX_CARDS = 12;
const MAX_DECODES = 2;

export function useImageUpload(lowResolution: boolean) {
  const [cards, setCards] = useState<CardItem[]>([]);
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
            commit(current.map((card) => (card.id === id ? { ...card, photo } : card)));
          })
          .catch(() => {
            if (cardsRef.current.some((card) => card.id === id)) removeCard(id);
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
    (files: FileList | File[]) => {
      const current = cardsRef.current;
      const accepted = Array.from(files)
        .filter((file) => file.type.startsWith("image/") && file.size <= 20 * 1024 * 1024)
        .slice(0, MAX_CARDS - current.length);
      if (!accepted.length) return 0;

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
    commit([]);
  }, [commit]);

  useEffect(
    () => () => {
      queue.current = [];
      cardsRef.current = [];
    },
    [],
  );

  return { cards, addFiles, removeCard, clear };
}
