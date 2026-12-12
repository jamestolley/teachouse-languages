(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  extension.constants = {
    classes: {
      processedNode: "tibetan-extension-node",
      word: "tibetan-extension-word",
      wordMatched: "is-matched",
      wordUnmatched: "is-unmatched",
      tooltip: "tibetan-extension-tooltip",
      tooltipVisible: "is-visible",
      linkChoice: "tibetan-extension-link-choice",
      sentenceEnd: "tibetan-extension-sentence-end"
    },
    storageKeys: {
      // chrome.storage.local: what each downloaded language pack holds.
      packState: "packState",
      // chrome.storage.local: whether a downloaded voice is installed.
      voiceState: "voiceState"
    },
    messages: {
      refreshAnnotations: "refresh-annotations",
      insertTestText: "insert-test-text",
      // Page scripts ask the background to segment text and look words up.
      lexiconSegment: "lexicon-segment",
      lexiconLookup: "lexicon-lookup",
      // Options downloads or removes a language's dictionary.
      packInstall: "pack-install",
      packRemove: "pack-remove",
      // Options downloads or removes a voice; pages ask for a word read aloud.
      voiceInstall: "voice-install",
      voiceRemove: "voice-remove",
      voiceSpeak: "voice-speak"
    }
  };
})();
