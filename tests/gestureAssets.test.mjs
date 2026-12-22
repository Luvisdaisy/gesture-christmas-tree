import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

test("预热失败的 WASM 不计进度，重试时只累计完整资源", async (t) => {
  // 替代 Vite 的 ?url 导入和模型下载，单独检查预热进度。
  const modelBytes = 7_819_105;
  const jsBytes = 336_957;
  const wasmBytes = 14_936_533;
  const total = modelBytes + jsBytes + wasmBytes;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@mediapipe/tasks-vision?url") {
        return { url: 'data:text/javascript,export default "/vision.js"', shortCircuit: true };
      }
      if (specifier === "./handModel") {
        const source = `
          export const MODEL_BYTES = ${modelBytes};
          export async function downloadHandModel(signal, report) { report(MODEL_BYTES); }
        `;
        return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { preloadGestureAssets, visionUrl } = await import("../src/lib/gestureAssets.ts");

  let fail = true;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === visionUrl) return new Response("excluded");
    if (url.endsWith(".js")) return new Response(new Uint8Array(jsBytes));
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(wasmBytes - 1));
      },
      pull(controller) {
        if (fail) throw new Error("interrupted");
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    }));
  });

  async function start() {
    const progress = [];
    await preloadGestureAssets(new AbortController().signal, (p) => progress.push(p));
    return progress;
  }
  const withoutWasm = [modelBytes / total, (modelBytes + jsBytes) / total];
  assert.deepEqual(await start(), withoutWasm);
  fail = false;
  assert.deepEqual(await start(), [...withoutWasm, 1]);
});
