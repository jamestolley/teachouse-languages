(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  extension.defaults = {
    settings: {
      extensionEnabled: true,
      // The language pack pages like the dictionary use (src/languages).
      targetLanguage: "bo",
      // Languages annotated on web pages. Chinese and Japanese also need
      // their dictionary downloaded (Options > Languages).
      enabledLanguages: ["bo"],
      // The language definitions are shown in, where a dictionary offers a
      // choice (JMdict); English otherwise.
      definitionLanguage: "en",
      insertSpaces: true,
      tooltipMode: "click",
      showWylie: true,
      showPhonetic: false,
      minTibetanFontSize: 16,
      // Text size in the word pop-ups, in pixels.
      tooltipFontSize: 16,
      enabledDictionaries: ["botok-core", "curated", "84000", "hopkins"],
      tokenizerMode: "botok-general",
      colorByPos: false,
      posColorTheme: "vivid",
      // "background" fills the word with its color; "underline" draws a line.
      posColorStyle: "background",
      linkClickPrompt: true,
      highlightKnowledge: true,
      newWordsPerDay: 10,
      targetRetention: 0.9,
      // Hostnames where the user paused the extension from the popup.
      pausedSites: []
    }
  };
})();
