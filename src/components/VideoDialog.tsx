import { useEffect, useRef, useState } from "react";
import { useVideoRecorder, type RecorderProps } from "@/hooks/useVideoRecorder";
import { useI18n } from "@/i18n/useI18n";
import { TRACKS, cueAt, DURATION } from "@/lib/beatmap";
import { videoSize } from "@/lib/videoFrame";

export default function VideoDialog(props: RecorderProps & { onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [track, setTrack] = useState(TRACKS[0]);
  const [playing, setPlaying] = useState("");
  const [hands, setHands] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [fullHD, setFullHD] = useState(false);
  const size = videoSize(fullHD, landscape);
  const [shareFailed, setShareFailed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { supported, canvas, phase, seconds, preview, error, reset, start } = useVideoRecorder(props);
  const live = phase === "countdown" || phase === "recording";
  const preparing = phase === "preparing";
  const cue = cueAt(track, Math.max(0, seconds + 0.25));
  const canShare = preview && typeof navigator.share === "function" &&
    navigator.canShare?.({ files: [preview.file] });

  useEffect(() => {
    const el = dialog.current!;
    const audio = player.current!;
    el.showModal();
    return () => {
      audio.pause();
      el.close();
    };
  }, []);

  async function share() {
    if (!preview) return;
    setSharing(true);
    setShareFailed(false);
    try {
      await navigator.share({ files: [preview.file] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setShareFailed(true);
    } finally {
      setSharing(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="poster-dialog movie-dialog"
      data-wide={landscape && (live || !!preview)}
      aria-labelledby="movie-title"
      onCancel={props.onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { if (e.target === e.currentTarget && !live) props.onClose(); }}
    >
      <div className={live || preview ? "poster-panel" : "movie-options"}>
        <header className="flex items-center justify-between">
          <h2 id="movie-title" className="text-lg text-[#fff3d8]">
            {t(preview ? "video.preview" : live ? "video.live" : "video.title")}
          </h2>
          <button className="h-9 w-9 text-2xl text-white/80" onClick={props.onClose} aria-label={t("video.close")}>×</button>
        </header>
        <audio ref={player} preload="none" onEnded={() => setPlaying("")} />
        <div className={live || preview ? "poster-preview movie-frame" : "hidden"}>
          <canvas ref={canvas} width={size.width} height={size.height} hidden={!live} />
          {preview && <video playsInline controls src={preview.url} aria-label={t("video.preview")} />}
          {phase === "countdown" && <strong className="movie-count">{Math.ceil(-seconds)}</strong>}
        </div>

        {phase === "setup" && (
          <>
            <p className="text-xs leading-relaxed text-white/75">{t("video.musicRights")}<br />
              <a className="underline underline-offset-2 break-all" href="https://v.douyin.com/pYIOYQWDIss/" target="_blank" rel="noreferrer">{t("video.douyinAuthor")}</a>
              <span aria-hidden="true"> · </span>
              <a className="underline underline-offset-2 break-all" href="https://music.163.com/#/user/home?id=1606290155" target="_blank" rel="noreferrer">{t("video.neteaseAuthor")}</a>
            </p>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm text-white/70">{t("video.music")}</legend>
              {TRACKS.map((item) => (
                <div key={item.url} className="movie-track" data-active={track === item}>
                  <button className="flex flex-1 items-center gap-3 py-3 text-left"
                    aria-pressed={track === item}
                    onClick={() => {
                      if (item !== track) {
                        player.current?.pause();
                        setPlaying("");
                        setTrack(item);
                      }
                    }}
                  >
                    <span className="movie-radio" />
                    <span>{item.name}<small className="block text-xs text-white/60">{item.artist}</small></span>
                  </button>
                  <button
                    className="movie-listen"
                    aria-label={t(playing === item.url ? "video.pause" : "video.listen", { name: item.name })}
                    onClick={() => {
                      const audio = player.current!;
                      audio.pause();
                      if (playing === item.url) return setPlaying("");
                      setTrack(item);
                      audio.src = item.url;
                      setPlaying(item.url);
                      void audio.play().catch(() => setPlaying((url) => url === item.url ? "" : url));
                    }}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d={playing === item.url ? "M6 4h4v16H6zm8 0h4v16h-4z" : "M7 4v16l13-8z"} />
                    </svg>
                  </button>
                </div>
              ))}
            </fieldset>
            <div className="movie-mode movie-orientation" role="group" aria-label={t("video.orientation")}>
              <button aria-pressed={!landscape} onClick={() => setLandscape(false)}>
                {t("video.portrait")} · 9:16
              </button>
              <button aria-pressed={landscape} onClick={() => setLandscape(true)}>
                {t("video.landscape")} · 16:9
              </button>
            </div>
            <div className="movie-mode movie-quality" role="group" aria-label={t("video.quality")}>
              {[false, true].map((high) => {
                const option = videoSize(high, landscape);
                return (
                  <button key={option.width} aria-pressed={fullHD === high} onClick={() => setFullHD(high)}>
                    {t(high ? "video.fullHD" : "video.hd")}
                    <small className="block text-xs tabular-nums">{option.width} × {option.height}</small>
                  </button>
                );
              })}
            </div>
            <div className="movie-mode">
              <button aria-pressed={!hands} onClick={() => { setHands(false); reset(); }}>{t("video.auto")}</button>
              <button aria-pressed={hands} onClick={() => { setHands(true); reset(); }}>{t("video.hands")}</button>
            </div>
            <p className="text-sm leading-relaxed text-white/80">{t(hands ? "video.privacy" : "video.autoHint")}</p>
            {(!supported || error) && (
              <p className="text-sm text-red-200" role="alert">
                {error ? t(error.key, error.params) : t("video.unsupported")}
              </p>
            )}
            <div className="poster-actions">
              <button disabled={!supported} onClick={() => {
                player.current?.pause();
                setPlaying("");
                void start(track, hands, t("brand.script"), size);
              }}>{t("video.start")}</button>
            </div>
          </>
        )}

        {(preparing || live) && (
          <>
            <div className="grid gap-3 text-center">
              {preparing ? (
                <p role="status">{hands && props.bus.status === "loading" && props.bus.message
                  ? t(props.bus.message.key, props.bus.message.params)
                  : t("video.preparing")}</p>
              ) : (
                <>
                  <div className="flex items-center justify-between text-[#f5d697]">
                    <span role="status">{hands ? t(cue.pose === "OPEN" ? "video.openPalm" : "video.fist") : track.name}</span>
                    <span className="text-sm tabular-nums">{Math.min(DURATION, Math.max(0, seconds)).toFixed(1)} / {DURATION}s</span>
                  </div>
                  <progress aria-label={t("video.live")} className="w-full" max={DURATION} value={Math.max(0, seconds)} />
                </>
              )}
            </div>
            <button className="py-2 text-sm text-white/75" onClick={reset}>{t("hud.cancel")}</button>
          </>
        )}

        {preview && (
          <>
            <button className="py-1 text-sm text-[#f5d697]" onClick={() => {
              setShareFailed(false);
              reset();
            }}>{t("video.retake")}</button>
            {shareFailed && <p role="alert" className="text-sm text-red-200">{t("video.shareError")}</p>}
            <div className="poster-actions">
              <a href={preview.url} download={preview.file.name}>
                {t("video.download", { format: preview.file.type === "video/mp4" ? "MP4" : "WebM" })}
              </a>
              {canShare && <button disabled={sharing} onClick={share}>{t("poster.share")}</button>}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
