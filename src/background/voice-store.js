// Downloaded voices (Tibetan), kept in IndexedDB and run in the background.
//
// Turning the voice on in Options downloads its files from the address in
// src/shared/pack-catalog.js and stores them here. When a page asks for a
// word to be read aloud, the voice model runs on this computer with ONNX
// Runtime (WebAssembly, packaged with the extension) and the page gets the
// sound back; no text or sound leaves the browser.
//
// What Options and pages read about each voice lives in chrome.storage.local
// under "voiceState": { installed, status, progress, error, installedAt }.
import * as ort from "onnxruntime-web/wasm";

const extension = globalThis.TibetanExtension;

const DB_NAME = "teahouse-voices";
const DB_VERSION = 1;
const STORE = "files";
const STATE_KEY = extension.constants.storageKeys.voiceState;
// Longer text is cut here, so one click can't keep the computer busy.
const MAX_CHARACTERS = 300;

// One thread, no worker: the extension pages aren't cross-origin isolated,
// and a word takes well under a second on one thread.
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

let dbPromise = null;
const installs = new Map();
const voices = new Map();

function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

const fileKey = (language, name) => `${language}/${name}`;

async function readState() {
  const stored = await chrome.storage.local.get(STATE_KEY);
  return stored[STATE_KEY] || {};
}

// Writes are queued, so two quick updates never undo each other.
let stateQueue = Promise.resolve();
function updateState(change) {
  stateQueue = stateQueue.then(async () => {
    const state = await readState();
    change(state);
    await chrome.storage.local.set({ [STATE_KEY]: state });
  }).catch((error) => console.error("[Teahouse:voice] could not save voice state", error));
  return stateQueue;
}

function setState(language, partial) {
  return updateState((state) => {
    state[language] = { ...(state[language] || {}), ...partial };
  });
}

function keepAlive() {
  const timer = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, 20000);
  return () => clearInterval(timer);
}

// Fetches one file, counting bytes as they arrive. Returns a Blob.
async function download(url, onBytes) {
  const response = await fetch(url, { cache: "no-store", credentials: "omit" });
  if (!response.ok || !response.body) {
    throw new Error(`${url} answered ${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes(value.length);
  }
  return new Blob(chunks);
}

async function runInstall(language) {
  const voice = extension.packCatalog.voice(language);
  if (!voice) {
    throw new Error(`No voice for ${language}`);
  }
  // Progress is counted against the size the catalog gives.
  const expected = voice.approxDownloadMb * 1024 * 1024;
  let received = 0;
  let lastReport = 0;
  const files = {};
  for (const name of voice.files) {
    files[name] = await download(voice.baseUrl + name, (bytes) => {
      received += bytes;
      const now = Date.now();
      if (now - lastReport > 500) {
        lastReport = now;
        setState(language, { status: "downloading", progress: Math.min(0.99, received / expected) });
      }
    });
  }
  setState(language, { status: "saving", progress: 0.99 });

  // The three small files are JSON; check them before keeping anything.
  for (const name of voice.files.filter((file) => file.endsWith(".json"))) {
    files[name] = JSON.parse(await files[name].text());
  }

  const db = await openDb();
  const transaction = db.transaction(STORE, "readwrite");
  const store = transaction.objectStore(STORE);
  for (const [name, value] of Object.entries(files)) {
    store.put(value, fileKey(language, name));
  }
  await transactionDone(transaction);
  voices.delete(language);
  return { bytes: received };
}

// Downloads the voice. Resolves when it is ready.
function install(language) {
  if (installs.has(language)) {
    return installs.get(language);
  }
  const stopKeepAlive = keepAlive();
  setState(language, { status: "downloading", progress: 0, error: "" });
  const work = runInstall(language)
    .then(async (result) => {
      await setState(language, {
        installed: true,
        status: "ready",
        progress: 1,
        bytes: result.bytes,
        installedAt: Date.now(),
        error: ""
      });
      return result;
    })
    .catch(async (error) => {
      console.error(`[Teahouse:voice] could not install the ${language} voice`, error);
      await setState(language, { status: "error", progress: 0, error: String(error?.message || error) });
      throw error;
    })
    .finally(() => {
      installs.delete(language);
      stopKeepAlive();
    });
  installs.set(language, work);
  return work;
}

async function remove(language) {
  const voice = extension.packCatalog.voice(language);
  const db = await openDb();
  const transaction = db.transaction(STORE, "readwrite");
  for (const name of voice?.files || []) {
    transaction.objectStore(STORE).delete(fileKey(language, name));
  }
  await transactionDone(transaction);
  const loaded = voices.get(language);
  voices.delete(language);
  loaded?.then((ready) => ready.session.release?.()).catch(() => {});
  await updateState((state) => {
    delete state[language];
  });
}

async function readFile(db, language, name) {
  return promisify(db.transaction(STORE).objectStore(STORE).get(fileKey(language, name)));
}

// Loads the model once; later words reuse it.
function loadVoice(language) {
  if (!voices.has(language)) {
    const ready = (async () => {
      const db = await openDb();
      const [config, vocab, tokenizerConfig, model] = await Promise.all(
        ["config.json", "vocab.json", "tokenizer_config.json", "model.onnx"].map((name) => readFile(db, language, name))
      );
      if (!model || !vocab) {
        throw new Error("The voice is not downloaded");
      }
      const session = await ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()), {
        executionProviders: ["wasm"]
      });
      return {
        session,
        tokenizer: extension.vitsTokenizer.create(vocab, tokenizerConfig || {}),
        sampleRate: Number(config?.sampling_rate) || 16000
      };
    })();
    ready.catch(() => voices.delete(language));
    voices.set(language, ready);
  }
  return voices.get(language);
}

// Float samples (-1..1) as 16-bit PCM in base64, small enough to send in
// one message.
function toBase64Pcm(samples) {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    pcm[index] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

// Reads text aloud with a downloaded voice: { sampleRate, audio } where
// audio is base64 16-bit mono PCM.
async function speak(language, text) {
  const { session, tokenizer, sampleRate } = await loadVoice(language);
  const ids = tokenizer.encode(String(text || "").slice(0, MAX_CHARACTERS));
  if (!ids.length) {
    throw new Error("Nothing to read");
  }
  const shape = [1, ids.length];
  const feeds = {};
  if (session.inputNames.includes("input_ids")) {
    feeds.input_ids = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), shape);
  }
  if (session.inputNames.includes("attention_mask")) {
    feeds.attention_mask = new ort.Tensor("int64", new BigInt64Array(ids.length).fill(1n), shape);
  }
  const results = await session.run(feeds);
  const waveform = results[session.outputNames[0]];
  return { sampleRate, audio: toBase64Pcm(waveform.data) };
}

// A download lives only as long as this background script. One that was
// still running when the browser stopped it can't go on, so say it didn't
// finish (a voice that was already installed stays installed).
updateState((state) => {
  for (const [language, item] of Object.entries(state)) {
    if ((item?.status === "downloading" || item?.status === "saving") && !installs.has(language)) {
      state[language] = { ...item, status: item.installed ? "ready" : "error", progress: item.installed ? 1 : 0, error: item.installed ? "" : "interrupted" };
    }
  }
});

extension.voiceStore = { install, remove, speak };
