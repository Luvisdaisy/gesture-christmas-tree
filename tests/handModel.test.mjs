import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const url = "/models/hand_landmarker-float16-1.task";
const model = readFileSync(new URL(`../public${url}`, import.meta.url));
const size = 1024 * 1024;
const ranges = Array.from({ length: Math.ceil(model.length / size) }, (_, i) =>
  `bytes=${i * size}-${Math.min((i + 1) * size, model.length) - 1}`
);

function partial(i, data = model.subarray(i * size, (i + 1) * size)) {
  return new Response(data, {
    status: 206,
    headers: { "Content-Range": `${ranges[i].replace("=", " ")}/${model.length}` },
  });
}

// 每个用例独立的模块内存，使用仓库实际模型校验分块边界和摘要。
async function setup(t, respond) {
  const { downloadHandModel, MODEL_BYTES } = await import(`../src/lib/handModel.ts?${t.name}`);
  assert.equal(MODEL_BYTES, model.length);
  const calls = [];
  const progress = [];
  t.mock.method(globalThis, "fetch", async (path, { headers, signal }) => {
    assert.equal(path, url);
    const i = ranges.indexOf(headers.Range);
    assert.notEqual(i, -1);
    calls.push(i);
    return respond(i, signal);
  });
  return {
    calls,
    progress,
    download: (controller = new AbortController()) =>
      downloadHandModel(controller.signal, (n) => progress.push(n)),
  };
}

test("只重试坏块，校验错误、短响应和重试不增加进度", async (t) => {
  const attempts = new Set();
  const { calls, progress, download } = await setup(t, (i) => {
    if (!attempts.has(i)) {
      attempts.add(i);
      if (i === 2) return partial(i, new Uint8Array(size));
      if (i === 7) return partial(i, model.subarray(7 * size, -1));
    }
    return partial(i);
  });
  assert.deepEqual(Buffer.from(await download()), model);
  assert.deepEqual(calls, [0, 1, 2, 2, 3, 4, 5, 6, 7, 7]);
  assert.deepEqual(progress, ranges.map((_, i) => Math.min((i + 1) * size, model.length)));
});

test("三次失败即停止，下一次启动复用已经校验的块", async (t) => {
  let failing = true;
  const { calls, progress, download } = await setup(t, (i) =>
    failing && i === 2 ? new Response(null, { status: 503 }) : partial(i)
  );
  await assert.rejects(download(), /2097152-3145727 after 3 attempts/);
  assert.deepEqual(calls, [0, 1, 2, 2, 2]);
  assert.deepEqual(progress, [size, 2 * size]);
  failing = false;
  assert.deepEqual(Buffer.from(await download()), model);
  assert.deepEqual(calls.slice(5), [2, 3, 4, 5, 6, 7]);
  assert.equal(progress.at(-1), model.length);
});

test("拒绝错位范围、错误总长度和截断的整包", async (t) => {
  const responses = [
    partial(1, model.subarray(0, size)),
    new Response(model.subarray(0, size), {
      status: 206, headers: { "Content-Range": "bytes 0-1048575/12345678" },
    }),
    new Response(model.subarray(0, -1)),
  ];
  const { calls, progress, download } = await setup(t, () => responses.shift());
  await assert.rejects(download(), /after 3 attempts/);
  assert.deepEqual(calls, [0, 0, 0]);
  assert.deepEqual(progress, []);
});

test("忽略 Range 时仅接收一次完整模型，并拆块缓存", async (t) => {
  const { calls, download } = await setup(t, () => new Response(model));
  assert.deepEqual(Buffer.from(await download()), model);
  assert.deepEqual(Buffer.from(await download()), model);
  assert.deepEqual(calls, [0]);
});

test("取消传递到在途请求，不再重试，重启时保留第一块", async (t) => {
  const controller = new AbortController();
  const { calls, progress, download } = await setup(t, (i, signal) => {
    if (i !== 1 || controller.signal.aborted) return partial(i);
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      controller.abort();
    });
  });
  await assert.rejects(download(controller), { name: "AbortError" });
  assert.deepEqual(calls, [0, 1]);
  assert.deepEqual(progress, [size]);
  assert.deepEqual(Buffer.from(await download()), model);
  assert.deepEqual(calls, [0, 1, 1, 2, 3, 4, 5, 6, 7]);
});

test("单块超时耗尽尝试后保留 TimeoutError", async (t) => {
  t.mock.method(AbortSignal, "timeout", () =>
    AbortSignal.abort(new DOMException("Simulated timeout", "TimeoutError"))
  );
  const { calls, progress, download } = await setup(t, (_, signal) => signal.throwIfAborted());
  await assert.rejects(download(), { name: "TimeoutError" });
  assert.deepEqual(calls, [0, 0, 0]);
  assert.deepEqual(progress, []);
});
