(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const MAX_PAUSED_SITES = 200;
  const POS_THEMES = ["vivid", "soft", "earth", "ocean", "contrast", "colorblind"];

  function normalizeSettings(raw) {
    const defaults = extension.defaults.settings;
    const merged = { ...defaults, ...raw };

    if (raw && "showTooltips" in raw && !("tooltipMode" in raw)) {
      merged.tooltipMode = raw.showTooltips ? "click" : "hover";
    }

    if (merged.tooltipMode !== "hover" && merged.tooltipMode !== "click") {
      merged.tooltipMode = defaults.tooltipMode;
    }

    if (!Array.isArray(merged.enabledDictionaries) || !merged.enabledDictionaries.length) {
      merged.enabledDictionaries = [...defaults.enabledDictionaries];
    } else {
      const catalog = extension.botokPackManifest?.dictionaryCatalog;
      if (catalog) {
        merged.enabledDictionaries = merged.enabledDictionaries.filter((id) => id in catalog);
        if (!merged.enabledDictionaries.length) {
          merged.enabledDictionaries = [...defaults.enabledDictionaries];
        }
      }
    }

    if (extension.languages && !extension.languages.ids().includes(merged.targetLanguage)) {
      merged.targetLanguage = defaults.targetLanguage;
    }

    const catalog = extension.packCatalog;
    if (!Array.isArray(merged.enabledLanguages)) {
      merged.enabledLanguages = [...defaults.enabledLanguages];
    } else if (catalog) {
      merged.enabledLanguages = [...new Set(merged.enabledLanguages.filter((id) => catalog.get(id)))];
    }

    const definitionLanguages = catalog
      ? new Set(catalog.ids().flatMap((id) => catalog.get(id).definitionLanguages))
      : null;
    if (typeof merged.definitionLanguage !== "string" || (definitionLanguages && !definitionLanguages.has(merged.definitionLanguage))) {
      merged.definitionLanguage = defaults.definitionLanguage;
    }

    const tooltipSize = Number(merged.tooltipFontSize);
    merged.tooltipFontSize = Number.isFinite(tooltipSize)
      ? Math.min(28, Math.max(12, Math.round(tooltipSize)))
      : defaults.tooltipFontSize;

    if (merged.tokenizerMode !== defaults.tokenizerMode) {
      merged.tokenizerMode = defaults.tokenizerMode;
    }

    // "Underline only" used to be a theme; it is now a style any theme can use.
    if (merged.posColorTheme === "underline") {
      merged.posColorTheme = defaults.posColorTheme;
      merged.posColorStyle = "underline";
    }
    if (!POS_THEMES.includes(merged.posColorTheme)) {
      merged.posColorTheme = defaults.posColorTheme;
    }
    if (!["background", "underline"].includes(merged.posColorStyle)) {
      merged.posColorStyle = defaults.posColorStyle;
    }

    const newWordsPerDay = Math.round(Number(merged.newWordsPerDay));
    merged.newWordsPerDay = Number.isFinite(newWordsPerDay)
      ? Math.min(50, Math.max(1, newWordsPerDay))
      : defaults.newWordsPerDay;

    if (![0.85, 0.9, 0.95].includes(Number(merged.targetRetention))) {
      merged.targetRetention = defaults.targetRetention;
    }
    merged.targetRetention = Number(merged.targetRetention);

    // chrome.storage.sync caps each item at 8 KB, so keep the list bounded.
    merged.pausedSites = Array.isArray(merged.pausedSites)
      ? [...new Set(merged.pausedSites.filter((site) => typeof site === "string" && site))].slice(-MAX_PAUSED_SITES)
      : [];

    return merged;
  }

  extension.storage = {
    async getSettings() {
      const raw = await chrome.storage.sync.get(extension.defaults.settings);
      return normalizeSettings(raw);
    },

    async setSettings(partial) {
      const current = await this.getSettings();
      const next = normalizeSettings({ ...current, ...partial });
      await chrome.storage.sync.set(next);
      return next;
    },

    onSettingsChanged(listener) {
      const handler = async (_changes, areaName) => {
        if (areaName !== "sync") {
          return;
        }

        try {
          if (!chrome?.runtime?.id) {
            return;
          }
        } catch (_error) {
          return;
        }

        listener(await this.getSettings());
      };

      chrome.storage.onChanged.addListener(handler);
      return () => chrome.storage.onChanged.removeListener(handler);
    }
  };
})();
