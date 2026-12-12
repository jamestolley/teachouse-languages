// Checks the Chinese and Japanese language packs without the network:
// the CC-CEDICT and JMdict parsers, pinyin tone marks, Japanese
// deinflection, word splitting, and src/background/pack-store.js end to end
// (a gzipped download, streamed into a small in-memory IndexedDB, then
// split and looked up). The dictionaries here are a few hand-written lines.
//
//   npm run test:cjk
const fs = require("fs"), path = require("path"), vm = require("vm"), zlib = require("zlib");
const strict = require("assert/strict");
// Objects made inside the vm context have that context's prototypes, so
// deep comparisons go through JSON.
const assert = Object.assign((value, message) => strict.ok(value, message), strict, {
  deepEqual: (actual, expected, message) => strict.equal(JSON.stringify(actual), JSON.stringify(expected), message)
});
const repo = path.resolve(__dirname, "..");

const CEDICT = `# CC-CEDICT test lines
#! date=2026-12-01T00:00:00Z
中國 中国 [Zhong1 guo2] /China/
中國人 中国人 [Zhong1 guo2 ren2] /Chinese person/
人 人 [ren2] /person/people/
我 我 [wo3] /I; me; my/
是 是 [shi4] /is; are; am; yes/
學生 学生 [xue2 sheng5] /student/schoolchild/
大 大 [da4] /big/
大學 大学 [da4 xue2] /university/
大學生 大学生 [da4 xue2 sheng1] /university student/
生 生 [sheng1] /to be born/
女 女 [nu:3] /female/woman/
綠 绿 [lu:4] /green/
東 东 [dong1] /east/see also 東方|东方[dong1 fang1]/
`;

const ENTRY = (keb, reb, pos, gloss, extra = "") =>
  `<entry><ent_seq>1</ent_seq>${keb ? `<k_ele><keb>${keb}</keb>${extra}</k_ele>` : ""}<r_ele><reb>${reb}</reb></r_ele>` +
  `<sense>${pos.map((p) => `<pos>&${p};</pos>`).join("")}${gloss}</sense></entry>\n`;
const JMDICT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE JMdict [
<!ENTITY v1 "Ichidan verb">
<!ENTITY v5k "Godan verb with 'ku' ending">
<!ENTITY v5k-s "Godan verb - Iku/Yuku special class">
<!ENTITY vs "noun or participle which takes the aux. verb suru">
<!ENTITY vs-i "suru verb - included">
<!ENTITY n "noun (common) (futsuumeishi)">
<!ENTITY adj-i "adjective (keiyoushi)">
<!ENTITY prt "particle">
<!ENTITY pn "pronoun">
]>
<!-- JMdict created: 2026-12-10 -->
<JMdict>
${ENTRY("食べる", "たべる", ["v1"], "<gloss>to eat</gloss><gloss xml:lang=\"ger\">essen</gloss>", "<ke_pri>ichi1</ke_pri>")}${ENTRY("書く", "かく", ["v5k"], "<gloss>to write</gloss>")}${ENTRY("行く", "いく", ["v5k-s"], "<gloss>to go</gloss>")}${ENTRY("勉強", "べんきょう", ["n", "vs"], "<gloss>study</gloss>")}${ENTRY("美しい", "うつくしい", ["adj-i"], "<gloss>beautiful</gloss>")}${ENTRY("", "する", ["vs-i"], "<gloss>to do</gloss>")}${ENTRY("私", "わたし", ["pn"], "<gloss>I; me</gloss>")}${ENTRY("日本語", "にほんご", ["n"], "<gloss>Japanese (language)</gloss>")}${ENTRY("", "は", ["prt"], "<gloss>topic marker</gloss>")}${ENTRY("", "を", ["prt"], "<gloss>object marker</gloss>")}</JMdict>
`;

// A small stand-in for IndexedDB: string keys, get/put/delete, and
// delete(range) with IDBKeyRange.bound.
function fakeIDB() {
  const dbs = new Map();
  const later = (fn) => setTimeout(fn, 0);
  const inRange = (range, k) =>
    (range.lowerOpen ? k > range.lower : k >= range.lower) && (range.upperOpen ? k < range.upper : k <= range.upper);
  function makeDb(data) {
    return {
      objectStoreNames: { contains: (n) => data.has(n) },
      createObjectStore: (n) => data.set(n, new Map()),
      transaction() {
        const tx = {};
        let pending = 0;
        const settle = () => later(() => { if (pending === 0 && tx.oncomplete) tx.oncomplete(); });
        tx.objectStore = (n) => {
          const store = data.get(n);
          const op = (fn) => {
            const request = {};
            pending += 1;
            later(() => { request.result = fn(); pending -= 1; if (request.onsuccess) request.onsuccess(); settle(); });
            return request;
          };
          return {
            get: (k) => op(() => (store.has(k) ? structuredClone(store.get(k)) : undefined)),
            put: (v, k) => op(() => { store.set(k, structuredClone(v)); }),
            delete: (k) => op(() => {
              if (k && typeof k === "object") [...store.keys()].filter((key) => inRange(k, key)).forEach((key) => store.delete(key));
              else store.delete(k);
            })
          };
        };
        later(settle);
        return tx;
      }
    };
  }
  return {
    _dbs: dbs,
    open(name) {
      const request = {};
      later(() => {
        const fresh = !dbs.has(name);
        if (fresh) dbs.set(name, new Map());
        request.result = makeDb(dbs.get(name));
        if (fresh && request.onupgradeneeded) request.onupgradeneeded();
        request.onsuccess();
      });
      return request;
    }
  };
}
const IDBKeyRange = { bound: (lower, upper, lowerOpen = false, upperOpen = false) => ({ lower, upper, lowerOpen, upperOpen }) };

function response(bytes) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name === "content-length" ? String(bytes.length) : null) },
    body: new ReadableStream({
      start(controller) {
        // Two chunks, so the parsers see a line cut in half.
        const middle = Math.floor(bytes.length / 2);
        controller.enqueue(new Uint8Array(bytes.subarray(0, middle)));
        controller.enqueue(new Uint8Array(bytes.subarray(middle)));
        controller.close();
      }
    })
  };
}

function load(files, fetchImpl) {
  const storage = {};
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, structuredClone, URL,
    TextDecoder, TextDecoderStream, DecompressionStream, ReadableStream, Intl,
    indexedDB: fakeIDB(), IDBKeyRange,
    fetched: [],
    chrome: {
      runtime: { getPlatformInfo: async () => ({}) },
      permissions: { contains: async () => true },
      storage: { local: { get: async (k) => ({ [k]: storage[k] }), set: async (v) => Object.assign(storage, structuredClone(v)) } }
    }
  };
  ctx.fetch = fetchImpl || (async (url) => {
    ctx.fetched.push(url);
    if (url.includes("mdbg.net")) return response(zlib.gzipSync(Buffer.from(CEDICT)));
    // The EDRDG file, served already decompressed (Content-Encoding: gzip).
    if (url.startsWith("https://ftp.edrdg.org/")) return response(Buffer.from(JMDICT));
    throw new Error(`unexpected fetch ${url}`);
  });
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(repo, f), "utf8"), ctx, { filename: f });
  return { extension: ctx.TibetanExtension, ctx, storage };
}

const FILES = [
  "src/shared/constants.js", "src/shared/pack-catalog.js", "src/shared/cjk.js",
  "src/core/cedict.js", "src/core/jmdict.js", "src/core/deinflect.js", "src/core/cjk-segment.js",
  "src/background/pack-store.js"
];

const words = (tokens) => tokens.filter((t) => t.type === "word").map((t) => t.text);

module.exports = { load, FILES, words, assert };
if (require.main === module) (async () => {
  // The permission check below logs one expected error.
  const { extension, ctx, storage } = load(FILES);
  const { cjk, cedict, jmdict, deinflect, packStore } = extension;

  // Pinyin and CC-CEDICT lines.
  assert.equal(cjk.pinyinMarks("Zhong1 guo2"), "Zhōng guó");
  assert.equal(cjk.pinyinMarks("nu:3"), "nǚ");
  assert.equal(cjk.pinyinMarks("lu:4"), "lǜ");
  assert.equal(cjk.pinyinMarks("xue2 sheng5"), "xué sheng");
  assert.equal(cjk.pinyinMarks("gou3"), "gǒu");
  assert.equal(cjk.pinyinMarks("zhuang4"), "zhuàng");
  const line = cedict.parseLine("東 东 [dong1] /east/see also 東方|东方[dong1 fang1]/");
  assert.equal(line.t, "東");
  assert.equal(line.s, "东");
  assert.equal(line.p, "dōng");
  assert.ok(line.g[1].includes("dōng fāng"), "bracketed pinyin in a gloss gets tone marks");
  assert.equal(cedict.parseLine("# comment"), null);

  // JMdict entries and deinflection.
  const reader = jmdict.createReader("eng");
  const parsed = [...reader.push(JMDICT.slice(0, 900)), ...reader.push(JMDICT.slice(900)), ...reader.end()];
  assert.equal(parsed.length, 10);
  assert.equal(reader.info.date, "2026-12-10");
  assert.equal(reader.info.entities.v1, "Ichidan verb");
  const taberu = parsed[0];
  assert.deepEqual(taberu.k, ["食べる"]);
  assert.equal(taberu.c, 1, "ichi1 marks a common word");
  assert.deepEqual(taberu.s[0].g, ["to eat"]);
  const german = jmdict.parseEntry(JMDICT.slice(JMDICT.indexOf("<entry>"), JMDICT.indexOf("</entry>") + 8), "ger");
  assert.deepEqual(german.s[0].g, ["essen"]);
  const fallback = jmdict.parseEntry(JMDICT.slice(JMDICT.indexOf("<entry>"), JMDICT.indexOf("</entry>") + 8), "fre");
  assert.equal(fallback.e, 1, "falls back to English and marks it");

  const lexicon = new Map();
  parsed.forEach((entry) => jmdict.headwords(entry).forEach((h) => lexicon.set(h, (lexicon.get(h) || 0) | jmdict.bitsOf(entry))));
  const jaLookup = (w) => lexicon.get(w) || 0;
  const base = (text) => {
    const hit = deinflect.deinflect(text).find((c) => jaLookup(c.term) && deinflect.fits(c, jaLookup(c.term)));
    return hit && hit.term;
  };
  for (const [form, dictionaryForm] of [
    ["食べました", "食べる"], ["食べさせられなかった", "食べる"], ["食べている", "食べる"], ["食べたい", "食べる"],
    ["書いて", "書く"], ["書かない", "書く"], ["書けば", "書く"], ["行った", "行く"], ["行って", "行く"],
    ["美しくない", "美しい"], ["美しかった", "美しい"], ["しました", "する"]
  ]) {
    assert.equal(base(form), dictionaryForm, `${form} -> ${dictionaryForm}`);
  }
  assert.equal(base("食べいた"), undefined, "no false match for a broken form");

  const sentence = extension.cjkSegment.segmentJapanese("私は日本語を勉強します。", jaLookup);
  assert.deepEqual(words(sentence), ["私", "は", "日本語", "を", "勉強します"]);
  const study = sentence.find((t) => t.text === "勉強します");
  assert.equal(study.lookupKey, "勉強", "noun + する looks up the noun");
  assert.ok(study.inflection.includes("する"));
  assert.equal(sentence[sentence.length - 1].type, "punctuation");
  const loanword = extension.cjkSegment.segmentJapanese("コンピュータを書く", jaLookup);
  assert.deepEqual(words(loanword), ["コンピュータ", "を", "書く"], "unknown katakana stays one word");

  const zh = new Map();
  CEDICT.split("\n").map(cedict.parseLine).filter(Boolean).forEach((e) => cedict.headwords(e).forEach((h) => zh.set(h, 1)));
  const zhLookup = (w) => zh.get(w) || 0;
  assert.deepEqual(words(extension.cjkSegment.segmentChinese("我是大学生。", zhLookup)), ["我", "是", "大学生"]);
  assert.deepEqual(words(extension.cjkSegment.segmentChinese("我是中國人", zhLookup)), ["我", "是", "中國人"]);

  // Run splitting: which text goes to which language.
  // Sentence marks stay in the run, so they can be clicked like Tibetan ones.
  assert.deepEqual(cjk.splitJapaneseRuns("Hi 私は。「」 ok").map((p) => [p.type, p.text]), [["text", "Hi "], ["run", "私は。「」"], ["text", " ok"]]);
  assert.deepEqual(cjk.splitChineseRuns("「」 ok").map((p) => p.type), ["text"], "punctuation alone stays text");

  // The pack store, end to end.
  await packStore.install("zh");
  assert.equal(storage.packState.zh.status, "ready");
  assert.equal(storage.packState.zh.count, 13);
  assert.equal(storage.packState.zh.date, "2026-12-01T00:00:00Z");
  const [zhTokens] = await packStore.segment("zh", ["我是大学生。"]);
  assert.deepEqual(words(zhTokens), ["我", "是", "大学生"]);
  const [university] = await packStore.lookup("zh", ["大学生"]);
  assert.equal(university[0].reading, "dà xué shēng");
  assert.deepEqual(university[0].glosses, ["university student"]);
  assert.equal(university[0].notes, "Traditional: 大學生");

  await packStore.install("ja", "en");
  assert.ok(ctx.fetched.includes("https://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz"));
  const [jaTokens] = await packStore.segment("ja", ["私は日本語を勉強します。", "ケーキを食べました"]);
  assert.deepEqual(words(jaTokens), ["私", "は", "日本語", "を", "勉強します"]);
  const [eat] = await packStore.lookup("ja", ["食べる"]);
  assert.equal(eat[0].reading, "たべる");
  assert.ok(eat[0].glosses.join(" ").includes("to eat"));
  assert.ok(eat[0].notes.includes("Ichidan"), "part of speech comes from the DTD");

  // An update replaces the old generation and leaves nothing behind.
  const db = ctx.indexedDB._dbs.get("teahouse-packs");
  const before = db.get("entries").size;
  await new Promise((r) => setTimeout(r, 5));
  await packStore.install("zh");
  assert.equal(db.get("entries").size, before, "the old Chinese generation was deleted");
  await packStore.remove("ja");
  assert.deepEqual(await packStore.lookup("ja", ["食べる"]), [[]]);
  assert.equal(storage.packState.ja, undefined);

  // Without the site permission, nothing is downloaded.
  ctx.chrome.permissions.contains = async () => false;
  const fetches = ctx.fetched.length;
  await assert.rejects(packStore.install("ja"), (error) => error.code === "permission");
  assert.equal(ctx.fetched.length, fetches);

  console.log("PASS: Chinese and Japanese parse, split, deinflect and store as expected.");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
