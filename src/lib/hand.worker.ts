// Classic Worker：MediaPipe 的自托管 WASM loader 需要 importScripts。
// 保持静态依赖为纯类型，开发服务器也能以 classic script 运行。
type HandModel = import("@mediapipe/tasks-vision").HandLandmarker;
type VisionModule = typeof import("@mediapipe/tasks-vision");
type HandRequest = import("./handInference").HandRequest;
const reply = (message: import("./handInference").Reply) => self.postMessage(message);

let model: HandModel | undefined;
self.onmessage = async ({ data }: MessageEvent<HandRequest>) => {
  try {
    if ("moduleUrl" in data) {
      const vision: VisionModule = await import(/* @vite-ignore */ data.moduleUrl);
      const fileset = await vision.FilesetResolver.forVisionTasks(data.wasm);
      model = await vision.HandLandmarker.createFromOptions(fileset, data.options);
      reply({ ready: true });
    } else {
      try {
        if (!model) throw new Error("Hand model not initialized");
        const result = model.detectForVideo(data.bitmap, data.timestamp);
        reply({ result });
      } finally {
        data.bitmap.close();
      }
    }
  } catch (error) {
    reply({ error: String(error) });
  }
};
