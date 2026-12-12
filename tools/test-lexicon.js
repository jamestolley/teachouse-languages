// Checks that the shared lexicon (src/core/botokTokenizer.js, used by the
// background through IndexedDB) segments and defines words exactly like the
// in-memory tokenizer, for several sets of enabled dictionaries.
//
// Run with: node tools/test-lexicon.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { isDeepStrictEqual } = require("util");

const root = path.resolve(__dirname, "..");

globalThis.chrome = {
  runtime: { id: "test", getURL: (resource) => resource },
  i18n: { getMessage: (key) => key, getUILanguage: () => "en" }
};
globalThis.fetch = async (resource) => {
  const text = fs.readFileSync(path.join(root, "public", resource), "utf8");
  return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
};

[
  "src/shared/defaults.js",
  "src/core/botokPackManifest.js",
  "src/core/botokTokenizer.js"
].forEach((file) => vm.runInThisContext(fs.readFileSync(path.join(root, file), "utf8"), { filename: file }));

const extension = globalThis.TibetanExtension;
const TSEK = "་";

function readForms(file, limit) {
  return fs
    .readFileSync(path.join(root, "public/data/dialect_packs/botok_general/dictionary", file), "utf8")
    .split(/\r?\n/u)
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("\t")[0])
    .filter((form) => /[ཀ-ྼ]/u.test(form))
    .slice(0, limit);
}

// Real sentences, then long runs of dictionary words with common particles
// and case endings, so compounds, inflections and leftovers all appear.
function buildCorpus() {
  const sentences = [
    "བོད་སྐད་ཡིག་ལ་མི་མང་པོས་དགའ་པོ་བྱེད།",
    "ཆོས་དང་ཞི་བདེ་ནི་གལ་ཆེན་པོ་རེད།",
    "དགེ་རྒན་ཞིག་གིས་བོད་སྐད་བསླབས།",
    "ཨོཾ་ག་ཏེ་ག་ཏེ་པཱ་ར་ག་ཏེ་པཱ་ར་སཾ་ག་ཏེ་བོ་དྷི་སྭཱ་ཧཱ།",
    "བྱམས་པ་དང་སྙིང་རྗེ་ནི་སེམས་ཀྱི་ནོར་ཆེན་ཡིན།",
    "བོད་ཀྱི་རི་རྒྱུད་མཐོང་ན་སེམས་དགའ་བ་ལངས།",
    "༢༠༢༦ ལོའི་ཟླ་བ་༡༢ པའི་ཚེས་༡༡ ལ།",
    "རྒྱལ་སྤྱིའི་གནས་ཚུལ། ། ཀུན་ཏུ་བཟང་པོར་ཕྱག་འཚལ་ལོ། །"
  ];
  const forms = [
    ...readForms("words/tsikchen.tsv", 4000),
    ...readForms("words/hopkins.tsv", 2000),
    ...readForms("words/84000.tsv", 2000),
    ...readForms("words/actib_pos.tsv", 2000),
    ...readForms("words_non_inflected/particles.tsv", 500)
  ];
  const endings = ["", "", "", "ར", "ས", "འི", "འམ", "འང", "འོ", "ཀྱི", "གིས", "ལ", "ནི", "དང"];
  const runs = [...sentences];
  for (let start = 0; start < forms.length; start += 40) {
    runs.push(
      forms
        .slice(start, start + 40)
        .map((form, index) => {
          const ending = endings[(start + index) % endings.length];
          const base = form.replace(/་$/u, "");
          if (!ending) {
            return base;
          }
          return ending.length <= 2 && index % 2 ? `${base}${ending}` : `${base}${TSEK}${ending}`;
        })
        .join(TSEK) + "།"
    );
  }
  return { runs, terms: forms.slice(0, 3000) };
}

async function main() {
  const started = Date.now();
  await extension.lexicon.ensurePack();
  const { wordShards, senses, entryShards } = extension.lexicon.buildLexicon();
  const buildMs = Date.now() - started;

  // Records go through structured clone, as they do through IndexedDB.
  let fetches = 0;
  const read = (map) => async (keys) => {
    fetches += keys.length;
    const found = new Map();
    keys.forEach((key) => {
      if (map.has(key)) {
        found.set(key, structuredClone(map.get(key)));
      }
    });
    return found;
  };
  const store = { getWordShards: read(wordShards), getSenses: read(senses), getEntryShards: read(entryShards) };

  const { runs, terms } = buildCorpus();
  const settingsList = [
    { enabledDictionaries: ["botok-core", "curated", "84000", "hopkins"] },
    { enabledDictionaries: ["botok-core"] },
    { enabledDictionaries: ["hopkins", "84000"] },
    { enabledDictionaries: ["curated"] }
  ];

  const errors = [];
  let tokenCount = 0;
  for (const settings of settingsList) {
    // Compare what pages show: lexicon senses are trimmed on purpose.
    const pageFields = (tokens) =>
      tokens.map((token) => {
        const copy = { ...token };
        delete copy.senses;
        return copy;
      });
    const expected = runs.map((run) => pageFields(extension.tokenizer.segment(run, settings)));
    const actual = (await extension.lexicon.segmentRuns(runs, settings, store)).map(pageFields);
    runs.forEach((run, index) => {
      tokenCount += expected[index].length;
      if (!isDeepStrictEqual(actual[index], expected[index]) && errors.length < 5) {
        errors.push(`segment differs for ${settings.enabledDictionaries.join("+")} in run ${index}: ${run.slice(0, 60)}`);
      }
    });

    const actualLookups = await extension.lexicon.lookup(terms, settings, store);
    terms.forEach((term, index) => {
      const expectedEntries = extension.botokLookup.lookup(term, settings);
      if (!isDeepStrictEqual(actualLookups[index], expectedEntries) && errors.length < 10) {
        errors.push(`lookup differs for ${settings.enabledDictionaries.join("+")}: ${term}`);
      }
    });
  }

  // 84000 kind markers become labels, and nothing shows raw <tags>.
  const compassion = extension.botokLookup
    .lookup("སྙིང་རྗེ", { enabledDictionaries: ["84000"] })
    .flatMap((entry) => entry.glosses || []);
  if (!compassion.includes("Karuṇā (name)") || !compassion.includes("compassion") || compassion.some((gloss) => gloss.includes("<"))) {
    errors.push(`84000 glosses for སྙིང་རྗེ are not tidied: ${compassion.join("; ")}`);
  }

  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }

  console.log(
    `Lexicon matches the in-memory tokenizer: ${runs.length} runs, ${tokenCount} tokens, ${terms.length} lookups, ` +
      `${settingsList.length} dictionary settings (${wordShards.size} word shards, ${senses.size} senses, ${entryShards.size} entry shards, ` +
      `built in ${buildMs} ms, ${fetches} record reads).`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
