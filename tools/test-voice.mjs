// Runs src/background/voice-store.js end to end in Node: download, speak and
// remove, with stand-ins for chrome.storage, IndexedDB and fetch, and a tiny
// hand-made ONNX model (waveform = input_ids * 0.001) in place of the voice.
// It checks the ONNX Runtime calls, the tokenizer wiring and the sound sent
// back; how the real voice sounds is checked by ear.
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const varint = (n) => { const out = []; n = BigInt(n); do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const tag = (f, w) => varint((f << 3) | w);
const bytes = (f, d) => [...tag(f, 2), ...varint(d.length), ...d];
const str = (f, s) => bytes(f, [...Buffer.from(s, "utf8")]);
const int = (f, n) => [...tag(f, 0), ...varint(n)];
const dim = (d) => bytes(1, typeof d === "number" ? int(1, d) : str(2, d));
const vi = (name, elem) => [...str(1, name), ...bytes(2, bytes(1, [...int(1, elem), ...bytes(2, [...dim(1), ...dim("L")])]))];
// waveform = Cast(input_ids) * 0.001, so ids show up in the sound.
const k = [...int(2, 1), ...tag(4, 5), ...new Uint8Array(new Float32Array([0.001]).buffer), ...str(8, "k")];
const nodes = [
  ...bytes(1, [...str(1, "input_ids"), ...str(2, "f"), ...str(4, "Cast"), ...bytes(5, [...str(1, "to"), ...int(3, 1), ...int(20, 2)])]),
  ...bytes(1, [...str(1, "f"), ...str(1, "k"), ...str(2, "waveform"), ...str(4, "Mul")])
];
const graph = [...nodes, ...str(2, "g"), ...bytes(5, k), ...bytes(11, vi("input_ids", 7)), ...bytes(11, vi("attention_mask", 7)), ...bytes(12, vi("waveform", 1))];
const model = Uint8Array.from([...int(1, 8), ...bytes(8, [...str(1, ""), ...int(2, 17)]), ...bytes(7, graph)]);

const served = {
  "config.json": JSON.stringify({ sampling_rate: 16000 }),
  "vocab.json": JSON.stringify({ "་": 0, "བ": 5, "ཀ": 9 }),
  "tokenizer_config.json": JSON.stringify({ add_blank: true, normalize: true }),
  "model.onnx": model
};
globalThis.fetch = async (url) => {
  const name = url.split("/").pop();
  if (!(name in served)) return new Response("missing", { status: 404 });
  return new Response(served[name]);
};

// chrome.storage.local and runtime stand-ins.
const local = {};
globalThis.chrome = {
  storage: { local: {
    get: async (key) => (key in local ? { [key]: structuredClone(local[key]) } : {}),
    set: async (items) => Object.assign(local, structuredClone(items))
  } },
  runtime: { getPlatformInfo: async () => ({}) }
};

// A small in-memory IndexedDB: one database, one store.
const stores = new Map();
function request(fn) {
  const req = {};
  queueMicrotask(() => { try { req.result = fn(); req.onsuccess?.(); } catch (e) { req.error = e; req.onerror?.(); } });
  return req;
}
globalThis.indexedDB = { open: () => {
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => stores.set(n, new Map()),
    transaction: (name) => {
      const tx = {};
      const store = stores.get(name);
      tx.objectStore = () => ({
        put: (v, key) => request(() => store.set(key, v)),
        get: (key) => request(() => store.get(key)),
        delete: (key) => request(() => store.delete(key))
      });
      setTimeout(() => tx.oncomplete?.(), 5);
      return tx;
    }
  };
  const req = { result: db };
  queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
  return req;
} };
globalThis.IDBKeyRange = {};

globalThis.TibetanExtension = {};
for (const file of ["src/shared/constants.js", "src/shared/pack-catalog.js", "src/core/vits-tokenizer.js"]) {
  new Function(fs.readFileSync(`${repo}/${file}`, "utf8"))();
}
const ext = globalThis.TibetanExtension;
ext.packCatalog.voice("bo").approxDownloadMb = 0.001;
const source = fs.readFileSync(`${repo}/src/background/voice-store.js`, "utf8")
  .replace('from "onnxruntime-web/wasm"', `from "${repo}/node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs"`);
const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "teahouse-voice-")), "voice-store.mjs");
fs.writeFileSync(copy, source);
// A download that was cut off when the browser stopped the background.
local.voiceState = { bo: { status: "downloading", progress: 0.4 } };
await import(copy);

const failures = [];
const check = (label, ok) => { if (!ok) failures.push(label); };
await new Promise((resolve) => setTimeout(resolve, 20));
check("a download cut off by a restart shows as not finished", local.voiceState.bo.status === "error" && local.voiceState.bo.error === "interrupted");

await ext.voiceStore.install("bo");
check("install marks the voice ready", local.voiceState?.bo?.installed === true && local.voiceState.bo.status === "ready");

const spoken = await ext.voiceStore.speak("bo", "བཀ།x");
const raw = Buffer.from(spoken.audio, "base64");
const pcm = Array.from(new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)));
check("the sample rate comes from config.json", spoken.sampleRate === 16000);
check(`speak returns the model's sound as 16-bit PCM (got ${pcm.join(",")})`, JSON.stringify(pcm) === JSON.stringify([0, 163, 0, 294, 0]));

let emptyError = "";
await ext.voiceStore.speak("bo", "།").catch((error) => { emptyError = error.message; });
check("text the voice can't read is refused", emptyError === "Nothing to read");

await ext.voiceStore.remove("bo");
check("remove clears the state and the files", !local.voiceState?.bo && stores.get("files").size === 0);
let removedError = "";
await ext.voiceStore.speak("bo", "བ").catch((error) => { removedError = error.message; });
check("speak after remove says the voice isn't downloaded", removedError === "The voice is not downloaded");

if (failures.length) {
  console.error(`FAIL: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("PASS: the voice downloads, reads text into sound and removes cleanly.");
process.exit(0);
