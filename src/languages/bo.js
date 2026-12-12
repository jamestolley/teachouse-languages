// Tibetan: the first Teahouse language pack.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const tibetan = extension.tibetan;

  extension.languages.register({
    id: "bo",
    name: "Tibetan",
    nativeName: "བོད་ཡིག",
    // For lang= attributes and Google Translate's source language.
    htmlLang: "bo",
    translateCode: "bo",
    // The voice the reader can download in Options reads words aloud
    // (src/shared/speech.js); without it there is no speaker button.
    speechLang: "bo",

    // Finding and splitting text. splitRuns returns {type, text} segments
    // where type is "text" for anything that isn't this language.
    containsText: tibetan.containsTibetan,
    splitRuns: tibetan.splitByTibetanRuns,
    // Lays tokens from the segmenter over the page's own characters.
    alignTokens: tibetan.alignTokens,
    normalizeLookupKey: tibetan.normalizeLookupKey,

    // Word splitting and dictionaries run in the background (lexicon-store).
    segmenter: "botok",
    dictionaries: ["botok-core", "curated", "84000", "hopkins"],

    // Sentence ends: shad and related marks. The sentence sent to a
    // translator gets suffix appended, and tsek trimmed as Tibetan does
    // before a shad (except after ང, as in ང་།).
    // Tibetan words keep the minimum font size from Options.
    minimumFontSize: true,
    // Words are split on tsek: unknown compounds are glossed by syllable.
    syllableSeparator: "་",

    sentenceEnd: {
      pattern: /([།-༒༔]+)/u,
      marks: /[།-༒༔]+/gu,
      trailing: /[\s།-༒༔]+$/u,
      tidy: (sentence) => sentence.replace(/(?<!ང)་$/u, ""),
      suffix: "།"
    },

    // Romanization and pronunciation shown in the definition box.
    transliterate: tibetan.toWylie,
    fromTransliteration: tibetan.fromWylie,
    transliterationName: "Wylie",
    pronounce: tibetan.toPhonetic,

    // Plain-words notes on particles and endings (particles.js).
    grammarNote: (term, pos) => extension.particles?.explain(term, pos) || null
  });
})();
