// Downloaded language packs (Chinese, Japanese), kept in IndexedDB.
//
// Turning a language on in Options downloads its dictionary straight from
// the publisher (src/shared/pack-catalog.js), reads it as it streams in, and
// stores three things under that language and a fresh generation id:
//   index:   first character -> { headword: word-class bits }, for splitting
//   words:   headword -> [entry ids]
//   entries: entry id -> the entry, as the parser left it
// The new generation replaces the old one only once it is complete, so an
// update that fails leaves the dictionary in use as it was.
//
// What Options and pages read about each pack lives in chrome.storage.local
// under "packState": { installed, status, progress, date, count, ... }.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const DB_NAME = "teahouse-packs";
  const DB_VERSION = 1;
  const STORES = { index: "index", words: "words", entries: "entries", meta: "meta" };
  const SEP = "\u001f";
  const WRITE_BATCH = 2000;
  const SHARD_CACHE = 600;
  const STATE_KEY = "packState";
  const MAX_ENTRIES_SHOWN = 8;

  let dbPromise = null;
  const installs = new Map();
  const metaCache = new Map();
  const shardCache = new Map();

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
          Object.values(STORES).forEach((name) => {
            if (!request.result.objectStoreNames.contains(name)) {
              request.result.createObjectStore(name);
            }
          });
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

  const key = (language, generation, item) => `${language}${SEP}${generation}${SEP}${item}`;

  function prefixRange(prefix) {
    return IDBKeyRange.bound(prefix, `${prefix}￿`);
  }

  async function readState() {
    const stored = await chrome.storage.local.get(STATE_KEY);
    return stored[STATE_KEY] || {};
  }

  // Merges into one pack's state. Writes are queued, so two quick updates
  // never undo each other.
  let stateQueue = Promise.resolve();
  function setState(language, partial) {
    stateQueue = stateQueue.then(async () => {
      const state = await readState();
      state[language] = { ...(state[language] || {}), ...partial };
      await chrome.storage.local.set({ [STATE_KEY]: state });
    }).catch((error) => console.error("[Teahouse:packs] could not save pack state", error));
    return stateQueue;
  }

  async function getMeta(language) {
    if (metaCache.has(language)) {
      return metaCache.get(language);
    }
    const db = await openDb();
    const meta = await promisify(db.transaction(STORES.meta).objectStore(STORES.meta).get(language));
    metaCache.set(language, meta || null);
    return meta || null;
  }

  function keepAlive() {
    const timer = setInterval(() => {
      chrome.runtime.getPlatformInfo().catch(() => {});
    }, 20000);
    return () => clearInterval(timer);
  }

  // The response body as text, gunzipped when it is still compressed (some
  // servers send .gz files with Content-Encoding, which the browser undoes).
  async function textStream(response, onBytes) {
    const reader = response.body.getReader();
    const first = await reader.read();
    const head = first.value || new Uint8Array();
    const gzipped = head[0] === 0x1f && head[1] === 0x8b;
    const counted = new ReadableStream({
      start(controller) {
        if (head.length) {
          onBytes(head.length);
          controller.enqueue(head);
        }
        if (first.done) {
          controller.close();
        }
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        onBytes(value.length);
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      }
    });
    const bytes = gzipped ? counted.pipeThrough(new DecompressionStream("gzip")) : counted;
    return bytes.pipeThrough(new TextDecoderStream("utf-8"));
  }

  async function fetchFirst(urls) {
    let lastError = null;
    for (const url of urls) {
      try {
        const response = await fetch(url, { cache: "no-store", credentials: "omit" });
        if (response.ok && response.body) {
          return response;
        }
        lastError = new Error(`${url} answered ${response.status}`);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("No download address");
  }

  function createParser(download) {
    if (download.format === "cedict") {
      const reader = extension.cedict.createReader();
      return {
        reader,
        headwords: extension.cedict.headwords,
        bits: () => 1,
        info: () => ({ date: reader.info.date })
      };
    }
    if (download.format === "jmdict") {
      const reader = extension.jmdict.createReader(download.glossLanguage);
      return {
        reader,
        headwords: extension.jmdict.headwords,
        bits: extension.jmdict.bitsOf,
        info: () => ({ date: reader.info.date, entities: reader.info.entities })
      };
    }
    throw new Error(`Unknown dictionary format ${download.format}`);
  }

  async function putAll(db, storeName, records) {
    for (let start = 0; start < records.length; start += WRITE_BATCH) {
      const transaction = db.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      records.slice(start, start + WRITE_BATCH).forEach(([recordKey, value]) => store.put(value, recordKey));
      await transactionDone(transaction);
    }
  }

  // Deletes every generation of a language except `keep`.
  async function deleteGenerations(db, language, keep) {
    const prefix = `${language}${SEP}`;
    for (const name of [STORES.index, STORES.words, STORES.entries]) {
      const transaction = db.transaction(name, "readwrite");
      const store = transaction.objectStore(name);
      if (keep) {
        // Everything before and after the kept generation's keys.
        store.delete(IDBKeyRange.bound(prefix, `${prefix}${keep}${SEP}`, false, true));
        store.delete(IDBKeyRange.bound(`${prefix}${keep}${SEP}￿`, `${prefix}￿`, true, false));
      } else {
        store.delete(prefixRange(prefix));
      }
      await transactionDone(transaction);
    }
  }

  async function runInstall(language, definitionLanguage) {
    const pack = extension.packCatalog.get(language);
    if (!pack || pack.source !== "download") {
      throw new Error(`${language} is not a downloadable language`);
    }
    if (chrome.permissions?.contains && !(await chrome.permissions.contains({ origins: pack.permissions }))) {
      const error = new Error("permission");
      error.code = "permission";
      throw error;
    }

    const download = pack.download(definitionLanguage);
    const db = await openDb();
    const previous = await getMeta(language);
    // Clear anything a cut-short download left behind.
    await deleteGenerations(db, language, previous?.generation);

    const generation = Date.now().toString(36);
    const parser = createParser(download);
    const index = new Map();
    const words = new Map();
    let count = 0;
    let maxLength = 1;
    let pending = [];

    const response = await fetchFirst(download.urls);
    const total = Number(response.headers.get("content-length")) || pack.approxDownloadMb * 1024 * 1024;
    let received = 0;
    let lastReport = 0;
    const onBytes = (length) => {
      received += length;
      const now = Date.now();
      if (now - lastReport > 1000) {
        lastReport = now;
        setState(language, { status: "downloading", progress: Math.min(0.99, received / total) });
      }
    };

    const take = (entries) => {
      entries.forEach((entry) => {
        const id = count;
        count += 1;
        pending.push([key(language, generation, id), entry]);
        const bits = parser.bits(entry);
        parser.headwords(entry).forEach((headword) => {
          const first = String.fromCodePoint(headword.codePointAt(0));
          if (!index.has(first)) {
            index.set(first, {});
          }
          const shard = index.get(first);
          shard[headword] = (shard[headword] || 0) | bits;
          if (!words.has(headword)) {
            words.set(headword, []);
          }
          words.get(headword).push(id);
          maxLength = Math.max(maxLength, [...headword].length);
        });
      });
    };

    const stream = await textStream(response, onBytes);
    const textReader = stream.getReader();
    for (;;) {
      const { done, value } = await textReader.read();
      if (done) {
        break;
      }
      take(parser.reader.push(value));
      if (pending.length >= WRITE_BATCH) {
        const batch = pending;
        pending = [];
        await putAll(db, STORES.entries, batch);
      }
    }
    take(parser.reader.end());
    await putAll(db, STORES.entries, pending);
    pending = [];

    if (!count) {
      throw new Error("The downloaded file had no dictionary entries");
    }

    setState(language, { status: "saving", progress: 0.99 });
    await putAll(db, STORES.index, [...index].map(([first, shard]) => [key(language, generation, first), shard]));
    await putAll(db, STORES.words, [...words].map(([headword, ids]) => [key(language, generation, headword), ids]));

    const info = parser.info();
    const meta = {
      language,
      generation,
      date: info.date || response.headers.get("last-modified") || "",
      count,
      maxLength: Math.min(maxLength, extension.cjkSegment.MAX_WORD),
      entities: info.entities || null,
      definitionLanguage: download.format === "jmdict" ? definitionLanguage || "en" : "en",
      installedAt: Date.now()
    };
    // Written last: only now does the new generation take over.
    const transaction = db.transaction(STORES.meta, "readwrite");
    transaction.objectStore(STORES.meta).put(meta, language);
    await transactionDone(transaction);
    metaCache.set(language, meta);
    shardCache.clear();

    await deleteGenerations(db, language, generation);
    return meta;
  }

  // Downloads (or updates) a language. Resolves when it is ready.
  function install(language, definitionLanguage) {
    if (installs.has(language)) {
      return installs.get(language);
    }
    const stopKeepAlive = keepAlive();
    setState(language, { status: "downloading", progress: 0, error: "" });
    const work = runInstall(language, definitionLanguage)
      .then(async (meta) => {
        await setState(language, {
          installed: true,
          status: "ready",
          progress: 1,
          date: meta.date,
          count: meta.count,
          definitionLanguage: meta.definitionLanguage,
          installedAt: meta.installedAt,
          error: ""
        });
        return meta;
      })
      .catch(async (error) => {
        console.error(`[Teahouse:packs] could not install ${language}`, error);
        await setState(language, { status: "error", progress: 0, error: error.code || String(error?.message || error) });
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
    const db = await openDb();
    await deleteGenerations(db, language, null);
    const transaction = db.transaction(STORES.meta, "readwrite");
    transaction.objectStore(STORES.meta).delete(language);
    await transactionDone(transaction);
    metaCache.set(language, null);
    shardCache.clear();
    // Through the same queue as setState, so a late progress update can't
    // bring the entry back.
    stateQueue = stateQueue.then(async () => {
      const state = await readState();
      delete state[language];
      await chrome.storage.local.set({ [STATE_KEY]: state });
    });
    await stateQueue;
  }

  async function readShards(meta, chars) {
    const found = new Map();
    const missing = [];
    chars.forEach((char) => {
      const cacheKey = key(meta.language, meta.generation, char);
      if (shardCache.has(cacheKey)) {
        found.set(char, shardCache.get(cacheKey));
      } else {
        missing.push(char);
      }
    });
    if (missing.length) {
      const db = await openDb();
      const store = db.transaction(STORES.index).objectStore(STORES.index);
      const values = await Promise.all(missing.map((char) => promisify(store.get(key(meta.language, meta.generation, char)))));
      missing.forEach((char, position) => {
        const cacheKey = key(meta.language, meta.generation, char);
        if (shardCache.size >= SHARD_CACHE) {
          shardCache.delete(shardCache.keys().next().value);
        }
        shardCache.set(cacheKey, values[position] || null);
        found.set(char, values[position] || null);
      });
    }
    return found;
  }

  // Tokens for each run, as the content script expects them.
  async function segment(language, runs) {
    const meta = await getMeta(language);
    if (!meta) {
      return runs.map(() => []);
    }
    const shards = await readShards(meta, extension.cjkSegment.shardKeysFor(runs, language));
    const lookup = (word) => {
      const shard = shards.get(String.fromCodePoint(word.codePointAt(0)));
      return (shard && shard[word]) || 0;
    };
    const split = language === "ja" ? extension.cjkSegment.segmentJapanese : extension.cjkSegment.segmentChinese;
    return runs.map((run) => split(run, lookup, language === "ja" ? extension.cjkSegment.MAX_WORD : meta.maxLength));
  }

  async function lookup(language, terms) {
    const meta = await getMeta(language);
    if (!meta) {
      return terms.map(() => []);
    }
    const db = await openDb();
    const wordStore = db.transaction(STORES.words).objectStore(STORES.words);
    const idLists = await Promise.all(terms.map((term) => promisify(wordStore.get(key(language, meta.generation, term)))));
    const entryStore = db.transaction(STORES.entries).objectStore(STORES.entries);
    return Promise.all(
      idLists.map(async (ids, position) => {
        const entries = await Promise.all((ids || []).slice(0, 40).map((id) => promisify(entryStore.get(key(language, meta.generation, id)))));
        const term = terms[position];
        const shown = entries
          .filter(Boolean)
          .map((entry) => language === "ja"
            ? extension.jmdict.present(entry, term, meta.entities)
            : extension.cedict.present(entry, term));
        // Common words first (JMdict marks them), then file order.
        return shown
          .map((entry, order) => ({ entry, order }))
          .sort((left, right) => Number(Boolean(right.entry.common)) - Number(Boolean(left.entry.common)) || left.order - right.order)
          .slice(0, MAX_ENTRIES_SHOWN)
          .map(({ entry }) => {
            const rest = { ...entry };
            delete rest.common;
            return rest;
          });
      })
    );
  }

  // Downloads a fresh copy of any pack older than its refreshDays. Run from
  // a daily alarm; a pack whose site permission was taken back is skipped.
  async function refreshStale() {
    const state = await readState();
    for (const language of Object.keys(state)) {
      const pack = extension.packCatalog.get(language);
      const item = state[language];
      if (!pack?.refreshDays || !item?.installed || installs.has(language)) {
        continue;
      }
      if (Date.now() - (item.installedAt || 0) < pack.refreshDays * 86400000) {
        continue;
      }
      if (chrome.permissions?.contains && !(await chrome.permissions.contains({ origins: pack.permissions }))) {
        continue;
      }
      await install(language, item.definitionLanguage).catch(() => {});
    }
  }

  extension.packStore = { install, remove, segment, lookup, refreshStale, getMeta, STATE_KEY };
})();
