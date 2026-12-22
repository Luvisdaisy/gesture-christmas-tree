const MODEL_URL = "/models/hand_landmarker-float16-1.task";
export const MODEL_BYTES = 7_819_105;
const CHUNK_BYTES = 1024 * 1024;
const MAX_ATTEMPTS = 3;

// 与 public 中的模型一起更新。即使 URL 和大小不变，也不能拼接不同版本的块。
const CHUNK_SHA256 = [
  "481a1c7d49ae6082c3657f70db34324960e840ad0c0915d865c92dcf389c3390",
  "48fe1349b5d871f21f79268b1b0187cde02ae17bf83dc81681465d4edf637376",
  "02003745bfec6e1d15fda690aa16fad032e35918244b3e1ac02e19cc7f440da1",
  "61e6e8cffe9fde3f7e6f78abbc802f216e52f1962d48ee79c2b5049715398b93",
  "ae0c8ab964f91206d178fce13a059f7bdaf8fed2b6a760a5eafbeabe2989a9eb",
  "b1546156df957ed488ef90cf51d39528b52ed721923513742cc7a4b356a794b9",
  "26f5268f4b23459b2351b613eb5d762cc734a6d023761587b409b5324c20e386",
  "694766d1a4472672c2b2f9901bea00b1e30c30d2709a826cf3c59b20c81185a3",
];
const VERSION = [MODEL_URL, MODEL_BYTES, CHUNK_BYTES, ...CHUNK_SHA256].join(":");
const STORE = "chunks";
const CACHE_TIMEOUT_MS = 1500;
const memory = new Map<string, Uint8Array>();

// 隐私模式、配额不足、跨标签页阻塞时，缓存故障不应中断下载。
function openCache() {
  return new Promise<IDBDatabase | undefined>((resolve, reject) => {
    const request = indexedDB.open("gesture-hand-model", 1);
    const timer = setTimeout(() => {
      request.onsuccess = () => request.result.close();
      resolve(undefined);
    }, CACHE_TIMEOUT_MS);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  });
}

function cacheTransaction(db: IDBDatabase, key: string, bytes?: Uint8Array) {
  return new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(STORE, bytes ? "readwrite" : "readonly");
    const store = tx.objectStore(STORE);
    const request = bytes ? store.put(bytes, key) : store.get(key);
    const timer = setTimeout(() => reject(new Error("Model cache timeout")), CACHE_TIMEOUT_MS);
    tx.oncomplete = () => {
      clearTimeout(timer);
      resolve(request.result);
    };
    tx.onabort = () => {
      clearTimeout(timer);
      reject(tx.error);
    };
  });
}

async function readChunk(db: IDBDatabase | undefined, index: number) {
  const key = `${VERSION}:${index}`;
  const bytes = memory.get(key) ?? (db && await cacheTransaction(db, key).catch(() => undefined));
  if (bytes instanceof Uint8Array && await valid(bytes, index)) return bytes;
}

async function saveChunk(db: IDBDatabase | undefined, index: number, bytes: Uint8Array) {
  const key = `${VERSION}:${index}`;
  if (db) {
    try {
      await cacheTransaction(db, key, bytes);
      return;
    } catch {
      // 只有持久化失败的块才需要额外保留在页面内存中。
    }
  }
  memory.set(key, bytes);
}

async function valid(bytes: Uint8Array, index: number) {
  const length = Math.min(CHUNK_BYTES, MODEL_BYTES - index * CHUNK_BYTES);
  if (bytes.byteLength !== length) return false;
  if (!(bytes.buffer instanceof ArrayBuffer) || bytes.buffer.byteLength !== length) return false;
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer);
  const hex = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  return hex === CHUNK_SHA256[index];
}

function backoff(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// 串行请求，避免服务器忽略 Range 时并发下载多份整包。
async function fetchChunks(index: number, signal: AbortSignal): Promise<Uint8Array[]> {
  const start = index * CHUNK_BYTES;
  const end = Math.min(start + CHUNK_BYTES, MODEL_BYTES) - 1;
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(45_000);
    try {
      const response = await fetch(MODEL_URL, {
        headers: { Range: `bytes=${start}-${end}` },
        cache: "no-store",
        signal: AbortSignal.any([signal, timeout]),
      });
      const full = response.status === 200;
      const range = response.headers.get("Content-Range");
      if (!full && (response.status !== 206 || range !== `bytes ${start}-${end}/${MODEL_BYTES}`)) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}, Content-Range: ${range}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (full && bytes.length !== MODEL_BYTES) throw new Error(`Invalid model length: ${bytes.length}`);
      const chunks = full
        ? CHUNK_SHA256.map((_, i) => bytes.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES))
        : [bytes];
      for (const [i, chunk] of chunks.entries()) {
        signal.throwIfAborted();
        if (!(await valid(chunk, full ? i : index))) {
          throw new Error(`Invalid length or SHA-256 for chunk ${full ? i : index}`);
        }
      }
      return full ? chunks.slice(index) : chunks;
    } catch (cause) {
      signal.throwIfAborted();
      if (attempt === MAX_ATTEMPTS) {
        if (timeout.aborted) throw timeout.reason;
        throw new Error(
          `Failed to fetch hand model bytes ${start}-${end} after ${attempt} attempts`,
          { cause },
        );
      }
      await backoff(300 * attempt, signal);
    }
  }
}

export async function downloadHandModel(signal: AbortSignal, onBytes: (bytes: number) => void) {
  signal.throwIfAborted();
  const model = new Uint8Array(MODEL_BYTES);
  const db = await openCache().catch(() => undefined);
  let written = 0;
  try {
    let index = 0;
    while (index < CHUNK_SHA256.length) {
      signal.throwIfAborted();
      const cached = await readChunk(db, index);
      const chunks = cached ? [cached] : await fetchChunks(index, signal);
      for (const chunk of chunks) {
        signal.throwIfAborted();
        if (!cached) await saveChunk(db, index, chunk);
        signal.throwIfAborted();
        model.set(chunk, written);
        index++;
        written += chunk.length;
        onBytes(written);
      }
    }
    signal.throwIfAborted();
    if (written !== MODEL_BYTES) throw new Error("Invalid hand model length");
    return model;
  } finally {
    db?.close();
  }
}
