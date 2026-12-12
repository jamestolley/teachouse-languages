(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const ui = {
    saveTimer: null
  };

  function getControls() {
    ui.extensionEnabled = document.getElementById("extensionEnabled");
    ui.insertSpaces = document.getElementById("insertSpaces");
    ui.tooltipMode = document.getElementById("tooltipMode");
    ui.showWylie = document.getElementById("showWylie");
    ui.showPhonetic = document.getElementById("showPhonetic");
    ui.colorByPos = document.getElementById("colorByPos");
    ui.posColorTheme = document.getElementById("posColorTheme");
    ui.posColorUnderline = document.getElementById("posColorUnderline");
    ui.colorPreview = document.getElementById("colorPreview");
    ui.linkClickPrompt = document.getElementById("linkClickPrompt");
    ui.highlightKnowledge = document.getElementById("highlightKnowledge");
    ui.minTibetanFontSize = document.getElementById("minTibetanFontSize");
    ui.tooltipFontSize = document.getElementById("tooltipFontSize");
    ui.dictionaryList = document.getElementById("dictionaryList");
    ui.statusLine = document.getElementById("statusLine");
    ui.pausedSitesList = document.getElementById("pausedSitesList");
    ui.languageList = document.getElementById("languageList");
    ui.definitionLanguage = document.getElementById("definitionLanguage");
    ui.voiceHint = document.getElementById("voiceHint");
    ui.voiceList = document.getElementById("voiceList");
  }

  // ---- Color preview ----------------------------------------------------------
  //
  // A sample sentence colored by the same content-script CSS the pages use,
  // so the preview always matches. The wrapper carries the theme and style
  // attributes that the content script puts on a page's <html>.

  const PREVIEW_WORDS = [
    ["བཀྲ་ཤིས་", "PROPN"],
    ["ཀྱིས་", "ADP"],
    ["དཔེ་ཆ་", "NOUN"],
    ["ཤིན་ཏུ་", "ADV"],
    ["ཡག་པོ་", "ADJ"],
    ["གཅིག་", "NUM"],
    ["ཉོས་", "VERB"],
    ["སོང་", "AUX"],
    ["།", "PUNCT"]
  ];

  function wordElement(text, pos) {
    const span = document.createElement("span");
    span.className = `tibetan-extension-word tibetan-extension-word--${pos}`;
    span.textContent = text;
    return span;
  }

  function renderColorPreview() {
    const text = document.getElementById("colorPreviewText");
    const legend = document.getElementById("colorLegend");
    text.replaceChildren(
      ...PREVIEW_WORDS.map(([word, pos], index) => {
        const span = wordElement(word, pos);
        if (index < PREVIEW_WORDS.length - 2) span.classList.add("is-spaced");
        return span;
      })
    );
    legend.replaceChildren(
      ...PREVIEW_WORDS.map(([, pos]) => {
        const item = document.createElement("li");
        const swatch = wordElement("", pos);
        swatch.classList.add("color-swatch");
        const label = document.createElement("span");
        label.textContent = extension.i18n.getMessage(`pos_${pos}`, pos);
        item.append(swatch, label);
        return item;
      })
    );
  }

  function updateColorPreview() {
    ui.colorPreview.dataset.tibetanExtensionPosTheme = ui.posColorTheme.value;
    ui.colorPreview.dataset.tibetanExtensionPosStyle = ui.posColorUnderline.checked
      ? "underline"
      : "background";
    ui.colorPreview.classList.toggle("is-off", !ui.colorByPos.checked);
  }

  function showColorSettings(settings) {
    ui.colorByPos.checked = settings.colorByPos;
    ui.posColorTheme.value = settings.posColorTheme;
    ui.posColorUnderline.checked = settings.posColorStyle === "underline";
    updateColorPreview();
  }

  // ---- Languages ------------------------------------------------------------
  //
  // Tibetan ships with the extension. Chinese and Japanese download their
  // dictionary from the publisher (src/shared/pack-catalog.js) when turned
  // on; the background does the work and reports progress in
  // chrome.storage.local, which this page follows.

  const { packState: PACK_STATE } = extension.constants.storageKeys;

  function message(key, values = {}) {
    return Object.entries(values).reduce(
      (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
      extension.i18n.getMessage(key)
    );
  }

  function uiLanguage() {
    try {
      return chrome.i18n.getUILanguage() || "en";
    } catch (_error) {
      return "en";
    }
  }

  function languageName(id) {
    try {
      return new Intl.DisplayNames([uiLanguage()], { type: "language" }).of(id) || id;
    } catch (_error) {
      return extension.packCatalog.get(id)?.name || id;
    }
  }

  async function readPackState() {
    return (await chrome.storage.local.get(PACK_STATE))[PACK_STATE] || {};
  }

  function statusText(pack, item) {
    if (pack.source === "bundled") {
      return { text: message("languageIncluded") };
    }
    if (item?.status === "downloading") {
      return { text: message("languageDownloading", { percent: Math.round((item.progress || 0) * 100) }) };
    }
    if (item?.status === "saving") {
      return { text: message("languageSaving") };
    }
    if (item?.status === "error") {
      if (item.error === "permission") {
        return { text: message("languagePermission", { site: siteOf(pack) }), error: true };
      }
      // An update that failed leaves the old dictionary in use.
      return { text: message("languageError"), error: !item.installed };
    }
    if (item?.installed) {
      const count = Number(item.count || 0).toLocaleString(uiLanguage());
      const date = (item.date || "").slice(0, 10);
      return { text: date ? message("languageReady", { count, date }) : message("languageReadyNoDate", { count }) };
    }
    return { text: message("languageNotDownloaded", { size: pack.approxDownloadMb }) };
  }

  function siteOf(pack) {
    return (pack.permissions || []).map((origin) => origin.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, "")).join(", ");
  }

  // Asks Chrome for the publisher's site. Must run straight from a click.
  function requestSite(pack) {
    return chrome.permissions.request({ origins: pack.permissions }).catch(() => false);
  }

  async function startDownload(pack, granted) {
    if (!granted) {
      const state = await readPackState();
      state[pack.id] = { ...(state[pack.id] || {}), status: "error", error: "permission" };
      await chrome.storage.local.set({ [PACK_STATE]: state });
      return false;
    }
    const settings = await extension.storage.getSettings();
    await chrome.runtime.sendMessage({
      type: extension.constants.messages.packInstall,
      language: pack.id,
      definitionLanguage: pack.id === "ja" ? settings.definitionLanguage : "en"
    });
    return true;
  }

  async function setLanguageOn(id, on) {
    const { enabledLanguages } = await extension.storage.getSettings();
    const next = on ? [...new Set([...enabledLanguages, id])] : enabledLanguages.filter((item) => item !== id);
    await extension.storage.setSettings({ enabledLanguages: next });
    flashSavedState();
  }

  function button(key, onClick, disabled) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = message(key);
    element.disabled = Boolean(disabled);
    element.addEventListener("click", onClick);
    return element;
  }

  function renderLanguages(settings, packState) {
    ui.packState = packState;
    const rows = extension.packCatalog.ids().map((id) => {
      const pack = extension.packCatalog.get(id);
      const item = packState[id];
      const busy = item?.status === "downloading" || item?.status === "saving";

      const row = document.createElement("div");
      row.className = "dictionary-item language-item";

      const copy = document.createElement("div");
      copy.className = "dictionary-copy";
      const name = document.createElement("strong");
      name.textContent = languageName(id);
      const native = document.createElement("span");
      native.className = "language-native";
      native.lang = id;
      native.textContent = pack.nativeName;
      name.appendChild(native);
      const status = statusText(pack, item);
      const statusLine = document.createElement("span");
      statusLine.className = `language-status${status.error ? " is-error" : ""}`;
      statusLine.textContent = status.text;
      copy.append(name, statusLine);

      const actions = document.createElement("div");
      actions.className = "language-actions";
      if (pack.source === "download") {
        if (item?.installed) {
          actions.appendChild(button("languageUpdate", () => requestSite(pack).then((granted) => startDownload(pack, granted)), busy));
          actions.appendChild(
            button("languageRemove", async () => {
              await chrome.runtime.sendMessage({ type: extension.constants.messages.packRemove, language: id });
              await setLanguageOn(id, false);
            }, busy)
          );
        } else if (settings.enabledLanguages.includes(id) && !busy) {
          actions.appendChild(button("languageDownload", () => requestSite(pack).then((granted) => startDownload(pack, granted))));
        }
      }

      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = settings.enabledLanguages.includes(id);
      toggle.setAttribute("aria-label", message("languageTurnOn", { language: languageName(id) }));
      toggle.addEventListener("change", () => {
        if (!toggle.checked) {
          setLanguageOn(id, false);
          return;
        }
        if (pack.source === "download" && !item?.installed) {
          // The request has to come straight from the click.
          requestSite(pack).then(async (granted) => {
            await setLanguageOn(id, true);
            await startDownload(pack, granted);
          });
          return;
        }
        setLanguageOn(id, true);
      });
      actions.appendChild(toggle);

      row.append(copy, actions);
      return row;
    });
    ui.languageList.replaceChildren(...rows);
  }

  function renderDefinitionLanguages(settings) {
    const options = extension.packCatalog.get("ja").definitionLanguages.map((code) => {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = languageName(code);
      return option;
    });
    ui.definitionLanguage.replaceChildren(...options);
    ui.definitionLanguage.value = settings.definitionLanguage;
  }

  async function refreshLanguages(settings) {
    renderLanguages(settings || (await extension.storage.getSettings()), await readPackState());
  }

  // Definitions in another language need the Japanese dictionary again.
  function onDefinitionLanguageChange() {
    const value = ui.definitionLanguage.value;
    const pack = extension.packCatalog.get("ja");
    const installed = ui.packState?.ja?.installed;
    // Asked straight from the change, and only when a download will follow.
    const ask = installed && ui.packState.ja.definitionLanguage !== value ? requestSite(pack) : null;
    (async () => {
      await extension.storage.setSettings({ definitionLanguage: value });
      flashSavedState();
      if (ask) {
        await startDownload(pack, await ask);
      }
    })();
  }

  // ---- Tibetan voice -----------------------------------------------------------
  //
  // The voice is downloaded only when the reader asks for it here. The
  // background does the work and reports progress in chrome.storage.local.

  const { voiceState: VOICE_STATE } = extension.constants.storageKeys;
  const VOICE_LANGUAGE = "bo";
  const VOICE_SAMPLE = "བཀྲ་ཤིས་བདེ་ལེགས།";

  async function readVoiceState() {
    return (await chrome.storage.local.get(VOICE_STATE))[VOICE_STATE] || {};
  }

  function voiceStatus(voice, item) {
    if (item?.status === "downloading") {
      return { text: message("languageDownloading", { percent: Math.round((item.progress || 0) * 100) }) };
    }
    if (item?.status === "saving") {
      return { text: message("voiceSaving") };
    }
    if (item?.status === "error") {
      if (item.error === "permission") {
        return { text: message("voicePermission", { site: siteOf(voice) }), error: true };
      }
      return { text: message("languageError"), error: true };
    }
    if (item?.installed) {
      return { text: message("voiceReady") };
    }
    return { text: message("languageNotDownloaded", { size: voice.approxDownloadMb }) };
  }

  async function setVoiceError(error) {
    const state = await readVoiceState();
    state[VOICE_LANGUAGE] = { ...(state[VOICE_LANGUAGE] || {}), status: "error", error };
    await chrome.storage.local.set({ [VOICE_STATE]: state });
  }

  // The permission request has to come straight from the click.
  function downloadVoice(voice) {
    requestSite(voice).then(async (granted) => {
      if (!granted) {
        await setVoiceError("permission");
        return;
      }
      await chrome.runtime.sendMessage({ type: extension.constants.messages.voiceInstall, language: VOICE_LANGUAGE });
    });
  }

  function renderVoice(state) {
    const voice = extension.packCatalog.voice(VOICE_LANGUAGE);
    if (!voice) {
      return;
    }
    const item = state[VOICE_LANGUAGE];
    const busy = item?.status === "downloading" || item?.status === "saving";
    ui.voiceHint.textContent = message("voiceHint", { size: voice.approxDownloadMb });

    const row = document.createElement("div");
    row.className = "dictionary-item language-item";
    const copy = document.createElement("div");
    copy.className = "dictionary-copy";
    const name = document.createElement("strong");
    name.textContent = voice.credit.name;
    name.lang = "en";
    const status = voiceStatus(voice, item);
    const statusLine = document.createElement("span");
    statusLine.className = `language-status${status.error ? " is-error" : ""}`;
    statusLine.textContent = status.text;
    copy.append(name, statusLine);

    const actions = document.createElement("div");
    actions.className = "language-actions";
    if (item?.installed) {
      actions.appendChild(button("speakWord", () => extension.speech?.speak(VOICE_SAMPLE, VOICE_LANGUAGE), busy));
      actions.appendChild(
        button("languageRemove", () => chrome.runtime.sendMessage({ type: extension.constants.messages.voiceRemove, language: VOICE_LANGUAGE }), busy)
      );
    } else if (!busy) {
      actions.appendChild(button("languageDownload", () => downloadVoice(voice)));
    }

    row.append(copy, actions);
    ui.voiceList.replaceChildren(row);
  }

  async function refreshVoice() {
    renderVoice(await readVoiceState());
  }

  function renderDictionaryList(settings) {
    ui.dictionaryList.replaceChildren();

    const catalog = Object.values(extension.botokPackManifest.dictionaryCatalog)
      .sort((left, right) => left.label.localeCompare(right.label));

    catalog.forEach((dictionary) => {
      const label = document.createElement("label");
      label.className = "dictionary-item";

      const copy = document.createElement("div");
      copy.className = "dictionary-copy";

      const name = document.createElement("strong");
      name.textContent = dictionary.label;
      copy.appendChild(name);

      const description = document.createElement("span");
      description.textContent = extension.i18n.getMessage(
        `dictDesc_${dictionary.id.replace(/\W/g, "_")}`,
        dictionary.description
      );
      copy.appendChild(description);

      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = dictionary.id;
      input.checked = settings.enabledDictionaries.includes(dictionary.id);
      input.addEventListener("change", saveSettings);

      label.appendChild(copy);
      label.appendChild(input);
      ui.dictionaryList.appendChild(label);
    });
  }

  function renderPausedSites(settings) {
    const items = settings.pausedSites.map((site) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = site;
      const resume = document.createElement("button");
      resume.type = "button";
      resume.textContent = extension.i18n.getMessage("resumeSite");
      resume.addEventListener("click", async () => {
        const { pausedSites } = await extension.storage.getSettings();
        await extension.storage.setSettings({ pausedSites: pausedSites.filter((paused) => paused !== site) });
      });
      item.append(name, resume);
      return item;
    });
    if (!items.length) {
      const empty = document.createElement("li");
      empty.className = "is-empty";
      empty.textContent = extension.i18n.getMessage("pausedSitesEmpty");
      items.push(empty);
    }
    ui.pausedSitesList.replaceChildren(...items);
  }

  function readSettingsFromControls() {
    const enabledDictionaries = Array.from(ui.dictionaryList.querySelectorAll("input:checked")).map(
      (input) => input.value
    );

    return {
      extensionEnabled: ui.extensionEnabled.checked,
      insertSpaces: ui.insertSpaces.checked,
      tooltipMode: ui.tooltipMode.value,
      showWylie: ui.showWylie.checked,
      showPhonetic: ui.showPhonetic.checked,
      colorByPos: ui.colorByPos.checked,
      posColorTheme: ui.posColorTheme.value,
      posColorStyle: ui.posColorUnderline.checked ? "underline" : "background",
      linkClickPrompt: ui.linkClickPrompt.checked,
      highlightKnowledge: ui.highlightKnowledge.checked,
      minTibetanFontSize: Number(ui.minTibetanFontSize.value) || 16,
      tooltipFontSize: Number(ui.tooltipFontSize.value) || 16,
      enabledDictionaries:
        enabledDictionaries.length > 0
          ? enabledDictionaries
          : [extension.defaults.settings.enabledDictionaries[0]]
    };
  }

  function flashSavedState() {
    ui.statusLine.textContent = extension.i18n.getMessage("settingsSaved");

    if (ui.saveTimer) {
      window.clearTimeout(ui.saveTimer);
    }

    ui.saveTimer = window.setTimeout(() => {
      ui.statusLine.textContent = extension.i18n.getMessage("settingsSyncMessage");
      ui.saveTimer = null;
    }, 1800);
  }

  async function saveSettings() {
    await extension.storage.setSettings(readSettingsFromControls());
    flashSavedState();
  }

  async function loadSettings() {
    const settings = await extension.storage.getSettings();
    ui.extensionEnabled.checked = settings.extensionEnabled;
    ui.insertSpaces.checked = settings.insertSpaces;
    ui.tooltipMode.value = settings.tooltipMode === "hover" ? "hover" : "click";
    ui.showWylie.checked = settings.showWylie;
    ui.showPhonetic.checked = settings.showPhonetic;
    showColorSettings(settings);
    ui.linkClickPrompt.checked = settings.linkClickPrompt;
    ui.highlightKnowledge.checked = settings.highlightKnowledge;
    ui.minTibetanFontSize.value = settings.minTibetanFontSize;
    ui.tooltipFontSize.value = settings.tooltipFontSize;
    renderDictionaryList(settings);
    renderPausedSites(settings);
    renderDefinitionLanguages(settings);
    await refreshLanguages(settings);
    await refreshVoice();
  }

  function bindEvents() {
    ui.extensionEnabled.addEventListener("change", saveSettings);
    ui.insertSpaces.addEventListener("change", saveSettings);
    ui.tooltipMode.addEventListener("change", saveSettings);
    ui.showWylie.addEventListener("change", saveSettings);
    ui.showPhonetic.addEventListener("change", saveSettings);
    for (const control of [ui.colorByPos, ui.posColorTheme, ui.posColorUnderline]) {
      control.addEventListener("change", () => {
        updateColorPreview();
        saveSettings();
      });
    }
    ui.linkClickPrompt.addEventListener("change", saveSettings);
    ui.highlightKnowledge.addEventListener("change", saveSettings);
    ui.minTibetanFontSize.addEventListener("change", saveSettings);
    ui.tooltipFontSize.addEventListener("change", saveSettings);
    ui.definitionLanguage.addEventListener("change", onDefinitionLanguageChange);
    for (const link of document.querySelectorAll("[data-about-link]")) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        chrome.tabs.create({ url: chrome.runtime.getURL("pages/about.html") });
      });
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes[PACK_STATE]) {
        refreshLanguages();
      }
      if (areaName === "local" && changes[VOICE_STATE]) {
        refreshVoice();
      }
    });

    extension.storage.onSettingsChanged((settings) => {
      ui.extensionEnabled.checked = settings.extensionEnabled;
      ui.insertSpaces.checked = settings.insertSpaces;
      ui.tooltipMode.value = settings.tooltipMode === "hover" ? "hover" : "click";
      ui.showWylie.checked = settings.showWylie;
      ui.showPhonetic.checked = settings.showPhonetic;
      showColorSettings(settings);
      ui.linkClickPrompt.checked = settings.linkClickPrompt;
      ui.highlightKnowledge.checked = settings.highlightKnowledge;
      ui.minTibetanFontSize.value = settings.minTibetanFontSize;
      ui.tooltipFontSize.value = settings.tooltipFontSize;
      renderDictionaryList(settings);
      renderPausedSites(settings);
      ui.definitionLanguage.value = settings.definitionLanguage;
      refreshLanguages(settings);
    });
  }

  async function init() {
    getControls();
    extension.i18n.localizePage();
    document.getElementById("extensionVersion").textContent = chrome.runtime.getManifest().version;
    renderColorPreview();
    bindEvents();
    await loadSettings();
  }

  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
