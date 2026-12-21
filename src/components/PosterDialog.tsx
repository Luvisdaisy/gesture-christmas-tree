import { useEffect, useRef, useState } from "react";
import type { WebGLRenderer } from "three";
import type { CardItem } from "@/hooks/useImageUpload";
import { useI18n } from "@/i18n/useI18n";
import { MAX_CARDS } from "@/lib/constants";
import { NICK_MAX } from "./BrandMark";

type Props = {
  rendererRef: React.RefObject<WebGLRenderer | null>;
  invalid: boolean;
  cards: CardItem[];
  nickname: string;
  onNickname: (value: string) => void;
  onFiles: (files: FileList, replace: boolean) => number;
  onClose: () => void;
};

type Preview = {
  cards: CardItem[];
  name: string;
  invitation: string;
  file: File;
  url: string;
};

export default function PosterDialog({
  rendererRef,
  invalid,
  cards,
  nickname,
  onNickname,
  onFiles,
  onClose,
}: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const invitation = t("poster.invitation");
  const greeting = t("brand.script");
  const name = nickname.trim();

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    setFailed(false);
    setShareFailed(false);
    const photos = cards.flatMap((c) => (c.photo ? [c.photo.canvas] : []));
    if (!photos.length || photos.length !== cards.length) return;

    let cancelled = false;
    // 连续输入昵称时合并更新。旧的异步任务不得覆盖新预览。
    const timer = window.setTimeout(async () => {
      try {
        const { composePoster } = await import("@/lib/poster");
        if (cancelled) return;
        if (!rendererRef.current) throw new Error("Renderer unavailable");
        const file = await composePoster(rendererRef.current, photos, name, greeting, invitation);
        if (!cancelled) {
          setPreview({ cards, name, invitation, file, url: URL.createObjectURL(file) });
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cards, name, greeting, invitation, rendererRef, retry]);

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  const visible = preview?.cards === cards ? preview : undefined;
  const ready = visible && visible.name === name && visible.invitation === invitation && !failed;
  const canShare =
    visible &&
    typeof navigator.share === "function" &&
    navigator.canShare?.({ files: [visible.file] });

  async function share() {
    if (!ready || !visible) return;
    setSharing(true);
    setShareFailed(false);
    try {
      // 点击时文件已生成，保留系统分享要求的用户激活状态。
      await navigator.share({ files: [visible.file] });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setShareFailed(true);
    } finally {
      setSharing(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="poster-dialog"
      aria-labelledby="poster-title"
      onCancel={onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="poster-panel">
        <div className="flex items-center justify-between">
          <h2 id="poster-title" className="text-lg text-[#fff3d8]">
            {t("poster.title")}
          </h2>
          <button
            className="h-9 w-9 text-2xl text-white/80"
            onClick={onClose}
            aria-label={t("poster.close")}
          >
            ×
          </button>
        </div>
        <div className="poster-preview" aria-busy={!ready && !failed && !!cards.length}>
          {visible && !failed ? (
            <img src={visible.url} alt={t("poster.title")} />
          ) : (
            <div role="status" className="px-4 text-center text-sm text-white/80">
              {failed ? (
                <>
                  <p>{t("poster.error")}</p>
                  <button
                    className="mt-3 text-[#f5d697] underline"
                    onClick={() => setRetry(retry + 1)}
                  >
                    {t("hud.retry")}
                  </button>
                </>
              ) : (
                t(cards.length ? "poster.loading" : "poster.invalid")
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <input
            className="min-w-0 flex-1 rounded-xl border border-white/20 bg-black/25 px-3 py-2 text-base outline-none focus:border-[#f5d697]"
            value={nickname}
            maxLength={NICK_MAX}
            aria-label={t("guide.nickname.label")}
            placeholder={t("guide.nickname.placeholder")}
            onChange={(e) => onNickname(e.target.value)}
          />
          <button className="py-2 text-sm text-[#f5d697]" onClick={() => picker.current?.click()}>
            {t("poster.reselect")}
          </button>
          <input
            ref={picker}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = e.target.files;
              if (files?.length) onFiles(files, true);
              e.target.value = "";
            }}
          />
        </div>
        <p className="text-center text-xs leading-relaxed text-white/70" role="status">
          {shareFailed
            ? t("poster.shareError")
            : invalid && cards.length
              ? t("poster.invalid")
              : t("poster.hint", { max: MAX_CARDS })}
        </p>
        <div className="poster-actions">
          <a
            href={ready ? visible.url : undefined}
            download={visible?.file.name}
            aria-disabled={!ready}
          >
            {t("poster.download")}
          </a>
          {canShare && (
            <button disabled={!ready || sharing} onClick={share}>
              {t("poster.share")}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
