// Chinese: a downloaded pack. Words come from CC-CEDICT, split and looked up
// in the background (src/core/cjk-segment.js, src/background/pack-store.js).
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const { cjk } = extension;

  extension.languages.register({
    id: "zh",
    name: "Chinese",
    nativeName: "中文",
    htmlLang: "zh",
    translateCode: "zh-CN",
    // Chrome's built-in voice reads words aloud (src/shared/speech.js).
    speechLang: "zh-CN",

    containsText: cjk.containsChinese,
    splitRuns: cjk.splitChineseRuns,
    alignTokens: cjk.alignTokens,
    normalizeLookupKey: (text) => String(text || "").trim(),
    sentenceEnd: cjk.sentenceEnd,

    segmenter: "cedict",
    dictionaries: ["cc-cedict"],
    // Pinyin comes with each dictionary entry.
    readingName: "Pinyin"
  });
})();
