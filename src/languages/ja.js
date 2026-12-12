// Japanese: a downloaded pack. Words come from JMdict; conjugated forms are
// taken back to their dictionary form before lookup (src/core/deinflect.js).
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const { cjk } = extension;

  extension.languages.register({
    id: "ja",
    name: "Japanese",
    nativeName: "日本語",
    htmlLang: "ja",
    translateCode: "ja",
    // Chrome's built-in voice reads words aloud (src/shared/speech.js).
    speechLang: "ja-JP",

    containsText: cjk.containsJapanese,
    splitRuns: cjk.splitJapaneseRuns,
    alignTokens: cjk.alignTokens,
    normalizeLookupKey: (text) => String(text || "").trim(),
    sentenceEnd: cjk.sentenceEnd,

    segmenter: "jmdict",
    dictionaries: ["jmdict"],
    // Kana readings come with each dictionary entry.
    readingName: "Reading"
  });
})();
