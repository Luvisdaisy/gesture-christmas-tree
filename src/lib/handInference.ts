import type { HandLandmarkerOptions, HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { WASM_SOURCES, visionUrl } from "./gestureAssets";

export type Inference = {
  worker: boolean;
  detect(video: HTMLVideoElement, timestamp: number): Promise<HandLandmarkerResult>;
  close(): void;
};

function options(modelAssetBuffer: Uint8Array, delegate: "GPU" | "CPU"): HandLandmarkerOptions {
  return {
    baseOptions: { modelAssetBuffer, delegate },
    runningMode: "VIDEO",
    numHands: 1,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
}

// 兼容不支持 Worker、OffscreenCanvas 或位图传输的浏览器。保留 CDN 和 CPU 兜底。
export async function mainInference(signal: AbortSignal, bytes: Uint8Array): Promise<Inference> {
  signal.throwIfAborted();
  const vision: typeof import("@mediapipe/tasks-vision") = await import(
    /* @vite-ignore */ visionUrl
  );
  let lastError: unknown;
  for (const wasm of WASM_SOURCES) {
    signal.throwIfAborted();
    const fileset = await vision.FilesetResolver.forVisionTasks(wasm);
    for (const delegate of ["GPU", "CPU"] as const) {
      signal.throwIfAborted();
      try {
        const model = await vision.HandLandmarker.createFromOptions(
          fileset,
          options(bytes, delegate),
        );
        if (signal.aborted) {
          model.close();
          throw signal.reason;
        }
        return {
          worker: false,
          detect: async (video, timestamp) => model.detectForVideo(video, timestamp),
          close: () => model.close(),
        };
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError;
}

export type HandRequest =
  | { moduleUrl: string; wasm: string; options: HandLandmarkerOptions }
  | { bitmap: ImageBitmap; timestamp: number };

export type Reply = { ready: true } | { result: HandLandmarkerResult } | { error: string };

async function workerInference(
  signal: AbortSignal,
  bytes: Uint8Array,
  delegate: "GPU" | "CPU",
): Promise<Inference> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./hand.worker.ts", import.meta.url));
  let closed = false;
  let rejectPending: ((reason: Error) => void) | undefined;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    worker.terminate();
    rejectPending?.(new Error("Worker stopped"));
  }
  signal.addEventListener("abort", close, { once: true });

  // 调用方只允许一个在途请求。初始化和每帧都有超时，避免 Worker 无响应时卡死。
  function request(message: HandRequest, timeout: number, transfer: Transferable[] = []) {
    return new Promise<Reply>((resolve, reject) => {
      if (closed) return reject(new Error("Worker unavailable"));
      const timer = window.setTimeout(() => fail(new Error("Worker timeout")), timeout);
      function done() {
        window.clearTimeout(timer);
        rejectPending = undefined;
        worker.onmessage = null;
      }
      function fail(error: Error) {
        done();
        reject(error);
      }
      rejectPending = fail;
      worker.onerror = (event) => fail(new Error(event.message));
      worker.onmessageerror = () => fail(new Error("Worker message failed"));
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        done();
        if ("error" in data) reject(new Error(data.error));
        else resolve(data);
      };
      try {
        worker.postMessage(message, transfer);
      } catch (error) {
        done();
        reject(error);
      }
    });
  }

  try {
    await request(
      {
        moduleUrl: new URL(visionUrl, location.href).href,
        wasm: WASM_SOURCES[0],
        // 结构化克隆，不转移原缓冲区，CPU 重试和运行时主线程回退仍需使用。
        options: options(bytes, delegate),
      },
      12_000,
    );
  } catch (error) {
    close();
    throw error;
  }
  // GPU 首次推理可能包含着色器编译，后续帧使用更短的故障检测时间。
  let firstFrame = true;
  return {
    worker: true,
    close,
    async detect(video, timestamp) {
      const bitmap = await createImageBitmap(video);
      try {
        const reply = await request({ bitmap, timestamp }, firstFrame ? 15_000 : 4_000, [bitmap]);
        firstFrame = false;
        if ("result" in reply) return reply.result;
        throw new Error("Unexpected worker response");
      } finally {
        // 转移失败或停止时仍由当前线程释放；转移成功后本地位图已分离。
        bitmap.close();
      }
    },
  };
}

export async function createInference(signal: AbortSignal, bytes: Uint8Array): Promise<Inference> {
  if (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  ) {
    for (const delegate of ["GPU", "CPU"] as const) {
      try {
        return await workerInference(signal, bytes, delegate);
      } catch {
        signal.throwIfAborted();
      }
    }
  }
  return mainInference(signal, bytes);
}
