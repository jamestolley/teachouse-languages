// Language packs. Each pack describes one language to read (the target
// language): how to find its text on a page, split it into words, look words
// up, and explain them. The rest of the extension asks the active pack, so a
// new Teahouse language is a new pack (see docs/language-packs.md), not a
// rewrite. The base language, the one definitions and the interface are in,
// comes from _locales and from each dictionary's own language.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const packs = new Map();
  let currentId = "bo";

  // Every pack must provide these; optional ones can be left out.
  const REQUIRED = ["id", "name", "nativeName", "htmlLang", "containsText", "splitRuns", "alignTokens", "normalizeLookupKey", "sentenceEnd"];

  extension.languages = {
    DEFAULT: "bo",

    register(pack) {
      const missing = REQUIRED.filter((key) => pack[key] === undefined);
      if (missing.length) {
        throw new Error(`Language pack ${pack.id || "?"} is missing ${missing.join(", ")}`);
      }
      packs.set(pack.id, Object.freeze({ ...pack }));
    },

    ids() {
      return [...packs.keys()];
    },

    get(id) {
      return packs.get(id) || packs.get(this.DEFAULT);
    },

    // The pack for the user's settings (falls back to Tibetan).
    active(settings) {
      return this.get(settings?.targetLanguage);
    },

    // The pack in use on this page: set from settings by the content script,
    // Tibetan until then.
    current() {
      return this.get(currentId);
    },

    use(id) {
      currentId = packs.has(id) ? id : this.DEFAULT;
      return this.current();
    },

    // Reads several languages on one page. Segments come back as
    // {type: "text"} or {type: "run", language}, one run per language.
    // Chinese and Japanese share Han characters: a run with kana is
    // Japanese, and a run of Han alone goes to `hint` ("zh" or "ja", from
    // the page's lang attribute or whether it has kana anywhere).
    reader(ids, hint) {
      const list = (ids || []).filter((id) => packs.has(id)).map((id) => packs.get(id));
      const byId = new Map(list.map((pack) => [pack.id, pack]));
      const tibetan = byId.get("bo");
      const chinese = byId.get("zh");
      const japanese = byId.get("ja");
      const cjkSplit = (japanese || chinese)?.splitRuns;
      const kana = globalThis.TibetanExtension.cjk?.hasKana || (() => false);

      function cjkLanguage(run) {
        if (!japanese) return "zh";
        if (!chinese) return "ja";
        return kana(run) || hint === "ja" ? "ja" : "zh";
      }

      function splitCjk(text) {
        if (!cjkSplit) {
          return [{ type: "text", text }];
        }
        return cjkSplit(text).map((segment) =>
          segment.type === "text" ? segment : { type: "run", text: segment.text, language: cjkLanguage(segment.text) }
        );
      }

      return {
        ids: list.map((pack) => pack.id),
        pack: (id) => byId.get(id) || null,
        containsText: (text) => list.some((pack) => pack.containsText(text)),
        splitRuns(text) {
          const first = tibetan
            ? tibetan.splitRuns(String(text || "")).map((segment) =>
                segment.type === "text" ? segment : { type: "run", text: segment.text, language: "bo" }
              )
            : [{ type: "text", text: String(text || "") }];
          return first.flatMap((segment) => (segment.type === "text" ? splitCjk(segment.text) : [segment]))
            .filter((segment) => segment.text);
        }
      };
    }
  };
})();
