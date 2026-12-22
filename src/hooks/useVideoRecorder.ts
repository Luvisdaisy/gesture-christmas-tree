import { useEffect, useRef, useState } from "react";
import type { WebGLRenderer } from "three";
import { createGestureBus, type GestureBus } from "./useHandGestures";
import { cueAt, DURATION, type Track, type VideoPerformance } from "@/lib/beatmap";
import { drawFrame, videoTitles, type VideoSize } from "@/lib/videoFrame";
import type { MessageDescriptor } from "@/i18n/messages";

export type RecorderProps = {
  bus: GestureBus;
  rendererRef: React.RefObject<WebGLRenderer | null>;
  onPerformance: (show: VideoPerformance | null) => void;
  nickname: string;
};

type Phase = "setup" | "preparing" | "countdown" | "recording" | "preview";

function recordingFormats() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported ||
      typeof AudioContext === "undefined" || !AudioContext.prototype.createMediaStreamDestination ||
      !HTMLCanvasElement.prototype.captureStream) return [];
  return [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ].filter((type) => MediaRecorder.isTypeSupported(type));
}

// 个别设备通过格式探测后，仍可能在启动指定分辨率的编码器时失败。
function startRecorder(stream: MediaStream, formats: string[], bitrate: number) {
  for (const mimeType of formats) {
    try {
      const writer = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
      writer.start();
      return { writer, mimeType };
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotSupportedError")) throw error;
    }
  }
  throw new Error("No supported video encoder");
}

export function useVideoRecorder({ bus, rendererRef, onPerformance, nickname }: RecorderProps) {
  const [formats] = useState(recordingFormats);
  const [phase, setPhase] = useState<Phase>("setup");
  const [error, setError] = useState<MessageDescriptor | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => () => cancel.current?.(), []);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  function reset() {
    cancel.current?.();
    setPreview(undefined);
    setError(null);
    setPhase("setup");
  }

  async function start(track: Track, hands: boolean, greeting: string, size: VideoSize) {
    const output = canvas.current;
    const renderer = rendererRef.current;
    if (!formats.length || !renderer || !output || cancel.current) return;
    const scene = renderer.domElement;
    const controller = new AbortController();
    const { signal } = controller;
    let audio: AudioContext | undefined;
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let animation = 0;
    let timer = 0;
    let ownsCamera = false;
    let stopRequested = false;

    function cleanup() {
      controller.abort();
      cancel.current = null;
      cancelAnimationFrame(animation);
      window.clearTimeout(timer);
      if (recorder?.state === "recording") recorder.stop();
      stream?.getTracks().forEach((track) => track.stop());
      void audio?.close();
      if (ownsCamera && (bus.status === "loading" || bus.status === "running")) bus.stop();
      onPerformance(null);
    }

    function fail(message: MessageDescriptor = { key: "video.error" }) {
      if (signal.aborted) return;
      cleanup();
      setError(message);
      setPhase("setup");
    }

    cancel.current = cleanup;
    setError(null);
    setPhase("preparing");
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) fail({ key: "video.interrupted" });
    }, { signal });
    scene.addEventListener("webglcontextlost", () => fail(), { signal });

    try {
      // 必须在用户点击的同步调用栈里启动音频，摄像头授权和模型下载可能很久。
      const context = new AudioContext();
      audio = context;
      const music = fetch(track.url, { signal }).then(async (response) => {
        if (!response.ok) throw new Error("Audio unavailable");
        return context.decodeAudioData(await response.arrayBuffer());
      });
      ownsCamera = hands && bus.status !== "running" && bus.status !== "loading";
      const [buffer, titles] = await Promise.all([
        music, videoTitles(greeting, nickname, size), context.resume(),
        ownsCamera ? bus.start() : undefined,
      ]);
      if (signal.aborted) return;
      const show: VideoPerformance = { bus: hands ? bus : createGestureBus(), size };
      if (!hands) {
        show.bus.sceneRotationY = bus.sceneRotationY;
        show.bus.scatterT = 0;
        show.bus.pose = "OPEN";
        show.spin = track.spin[0];
      }
      onPerformance(show);
      const ctx = output.getContext("2d", { alpha: false });
      if (!ctx) return fail();
      const source = context.createBufferSource();
      source.buffer = buffer;
      const destination = context.createMediaStreamDestination();
      source.connect(destination);
      source.connect(context.destination);
      const countdown = hands ? 3 : 1;
      const readyAt = performance.now();
      let countdownAt: number | undefined;
      let startedAt: number | undefined;
      let lastDraw = -Infinity;
      let lastTick = -Infinity;

      const record = () => {
        const capture = output.captureStream(30);
        stream = capture;
        capture.addTrack(destination.stream.getAudioTracks()[0]);
        const { writer, mimeType } = startRecorder(capture, formats, size.bitrate);
        recorder = writer;
        const chunks: Blob[] = [];
        writer.ondataavailable = ({ data }) => {
          if (data.size) chunks.push(data);
        };
        writer.onerror = () => fail();
        writer.onstop = () => {
          if (signal.aborted) return;
          if (!stopRequested || !chunks.length) return fail();
          const type = (chunks[0].type || writer.mimeType || mimeType).split(";")[0];
          const file = new File(chunks, "christmas-tree." + type.split("/")[1], { type });
          cleanup();
          setPreview({ file, url: URL.createObjectURL(file) });
          setPhase("preview");
        };
        const startTime = context.currentTime;
        startedAt = startTime;
        source.start(startTime, 0, DURATION);
        // 给编码器留出末尾音频包和一帧的时间，避免截断尾音、播放器显示 0:09。
        timer = window.setTimeout(() => {
          if (writer.state !== "recording" || context.currentTime - startTime < DURATION - 0.1) return fail();
          stopRequested = true;
          writer.stop();
        }, DURATION * 1000 + 100);
        setPhase("recording");
      };

      // 以音频时间为准，掉帧时跳到当前拍点。倒数、动作提示和控件在画布之外。
      const frame = (now: number) => {
        try {
          if (signal.aborted || stopRequested) return;
          if (hands && bus.status !== "running" && bus.status !== "loading") {
            return fail(bus.message ?? undefined);
          }
          const camera = hands ? bus.videoEl : null;
          if (hands && bus.status === "loading") {
            animation = requestAnimationFrame(frame);
            return;
          }
          if (scene.width !== size.width || scene.height !== size.height ||
              (hands && (!camera || camera.readyState < 2 || !camera.videoWidth || camera.ended))) {
            if (countdownAt !== undefined || now - readyAt > 5000) return fail();
            animation = requestAnimationFrame(frame);
            return;
          }
          if (countdownAt === undefined) {
            countdownAt = now;
            setPhase("countdown");
          }
          const remaining = countdown - (now - countdownAt) / 1000;
          if (remaining <= 0 && startedAt === undefined) record();
          const elapsed = startedAt === undefined ? -remaining : context.currentTime - startedAt;
          if (!hands && elapsed >= 0) {
            const cue = cueAt(track, elapsed);
            show.bus.pose = cue.pose;
            show.spin = cue.spin;
          }
          if (now - lastDraw >= 30) {
            drawFrame(ctx, scene, titles, camera, size);
            lastDraw = now;
          }
          const tick = Math.floor(elapsed * 10) / 10;
          if (tick !== lastTick) {
            setSeconds(tick);
            lastTick = tick;
          }
          animation = requestAnimationFrame(frame);
        } catch {
          fail();
        }
      };
      animation = requestAnimationFrame(frame);
    } catch {
      fail();
    }
  }

  return { supported: formats.length > 0, canvas, phase, seconds, preview, error, reset, start };
}
