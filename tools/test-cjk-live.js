// Downloads the real CC-CEDICT and JMdict files from their publishers and
// runs them through src/background/pack-store.js (with the same in-memory
// IndexedDB as test-cjk.js), then checks a few words. Needs the network:
// about 4 MB from www.mdbg.net and 10 MB from ftp.edrdg.org.
//
//   npm run test:cjk-live            (both)
//   node tools/test-cjk-live.js zh   (one)
const { load, FILES, words, assert } = require("./test-cjk.js");

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;

async function timed(label, work) {
  const start = Date.now();
  const result = await work();
  console.log(`${label}: ${((Date.now() - start) / 1000).toFixed(1)} s, heap ${mb(process.memoryUsage().heapUsed)}`);
  return result;
}

(async () => {
  const only = process.argv[2];
  const fetched = [];
  const { extension, storage } = load(FILES, async (url, options) => {
    fetched.push(url);
    return fetch(url, options);
  });
  const { packStore } = extension;

  if (!only || only === "zh") {
    await timed("Chinese download and install", () => packStore.install("zh"));
    const state = storage.packState.zh;
    console.log(`Chinese: ${state.count} entries, dictionary date ${state.date}`);
    assert.ok(state.count > 100000, "CC-CEDICT has over 100,000 entries");
    const [tokens] = await packStore.segment("zh", ["我是中国人。我们在大学学习汉语。"]);
    console.log("  split:", words(tokens).join(" | "));
    assert.deepEqual(words(tokens).slice(0, 3), ["我", "是", "中国人"]);
    const [china] = await packStore.lookup("zh", ["中国"]);
    console.log("  中国:", china[0].reading, "—", china[0].glosses.slice(0, 2).join("; "));
    assert.ok(china.some((entry) => entry.glosses.join(" ").includes("China")));
    const [traditional] = await packStore.lookup("zh", ["學習"]);
    assert.ok(traditional.length, "traditional characters are found too");
  }

  if (!only || only === "ja") {
    await timed("Japanese download and install", () => packStore.install("ja", "en"));
    const state = storage.packState.ja;
    console.log(`Japanese: ${state.count} entries, dictionary date ${state.date}, from ${fetched.find((url) => url.includes("edrdg"))}`);
    assert.ok(state.count > 150000, "JMdict has over 150,000 entries");
    const [sentence, verbs] = await packStore.segment("ja", ["私は日本語を勉強しています。", "昨日、友達とケーキを食べました。"]);
    console.log("  split:", words(sentence).join(" | "), "/", words(verbs).join(" | "));
    const study = sentence.find((token) => token.text.startsWith("勉強"));
    assert.ok(study && study.lookupKey === "勉強", "勉強しています is looked up as 勉強");
    const ate = verbs.find((token) => token.text === "食べました");
    assert.ok(ate && ate.lookupKey === "食べる", "食べました is looked up as 食べる");
    console.log("  食べました:", ate.lookupKey, "—", ate.inflection);
    const [eat] = await packStore.lookup("ja", ["食べる"]);
    console.log("  食べる:", eat[0].reading, "—", eat[0].glosses.slice(0, 2).join("; "), "—", eat[0].notes);
    assert.ok(eat.some((entry) => entry.glosses.join(" ").includes("eat")));
  }

  console.log("PASS: the real dictionaries download, install and look words up.");
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
