// Background service worker (an ES module, so the bundler follows imports).
// It owns the dictionaries: pages send it text and get words back, so no tab
// has to load a dictionary itself. Tibetan comes from the packaged lexicon
// (lexicon-store.js); downloaded languages from pack-store.js. Downloaded
// voices read words aloud (voice-store.js).
import "../shared/constants.js";
import "../shared/defaults.js";
import "../shared/pack-catalog.js";
import "../shared/storage.js";
import "../shared/cjk.js";
import "../core/botokPackManifest.js";
import "../core/botokTokenizer.js";
import "../core/cedict.js";
import "../core/jmdict.js";
import "../core/deinflect.js";
import "../core/cjk-segment.js";
import "./lexicon-store.js";
import "./pack-store.js";
import "../core/vits-tokenizer.js";
import "./voice-store.js";

const extension = globalThis.TibetanExtension;
const { messages } = extension.constants;

// Opens the welcome page once, when the extension is first installed
// (not on updates or browser restarts).
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    chrome.tabs.create({ url: chrome.runtime.getURL("pages/welcome.html") });
  }

  // Build the lexicon now, after an install or update, rather than when the
  // first Tibetan page asks for it.
  extension.lexiconStore.ensureReady().catch((error) => {
    console.error("[Teahouse:lexicon] could not prepare the lexicon", error);
  });
  scheduleRefresh();
});

// Downloaded dictionaries are refreshed from their publishers about once a
// month (EDRDG's licence asks for regular updates of JMdict).
const REFRESH_ALARM = "teahouse-pack-refresh";
function scheduleRefresh() {
  chrome.alarms?.create(REFRESH_ALARM, { delayInMinutes: 5, periodInMinutes: 720 });
}
chrome.runtime.onStartup.addListener(scheduleRefresh);
chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === REFRESH_ALARM) {
    extension.packStore.refreshStale().catch((error) => {
      console.error("[Teahouse:packs] refresh failed", error);
    });
  }
});

// Tibetan goes to the packaged lexicon, other languages to their packs.
function isDownloaded(language) {
  return typeof language === "string" && extension.packCatalog.get(language)?.source === "download";
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only this extension's own pages and content scripts.
  if (sender.id !== chrome.runtime.id) {
    return undefined;
  }

  let work = null;
  if (message?.type === messages.lexiconSegment && Array.isArray(message.runs)) {
    const runs = message.runs.map(String);
    work = (isDownloaded(message.language)
      ? extension.packStore.segment(message.language, runs)
      : extension.lexiconStore.segment(runs, message.settings)
    ).then((tokens) => ({ tokens }));
  } else if (message?.type === messages.lexiconLookup && Array.isArray(message.terms)) {
    const terms = message.terms.map(String);
    work = (isDownloaded(message.language)
      ? extension.packStore.lookup(message.language, terms)
      : extension.lexiconStore.lookup(terms, message.settings)
    ).then((entries) => ({ entries }));
  } else if (message?.type === messages.packInstall && isDownloaded(message.language)) {
    // Answers at once; Options follows progress in chrome.storage.local.
    extension.packStore.install(message.language, message.definitionLanguage).catch(() => {});
    work = Promise.resolve({ started: true });
  } else if (message?.type === messages.packRemove && isDownloaded(message.language)) {
    work = extension.packStore.remove(message.language).then(() => ({ removed: true }));
  } else if (message?.type === messages.voiceInstall && extension.packCatalog.voice(message.language)) {
    // Answers at once; Options follows progress in chrome.storage.local.
    extension.voiceStore.install(message.language).catch(() => {});
    work = Promise.resolve({ started: true });
  } else if (message?.type === messages.voiceRemove && extension.packCatalog.voice(message.language)) {
    work = extension.voiceStore.remove(message.language).then(() => ({ removed: true }));
  } else if (message?.type === messages.voiceSpeak && extension.packCatalog.voice(message.language)) {
    work = extension.voiceStore.speak(message.language, String(message.text || ""));
  }

  if (!work) {
    return undefined;
  }

  work
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => {
      console.error("[Teahouse:lexicon] request failed", error);
      sendResponse({ ok: false, error: String(error?.message || error) });
    });
  return true;
});

// The keyboard shortcut (chrome://extensions/shortcuts) pauses or resumes
// the current site, like the switch in the popup. Pressing it grants
// activeTab, so the tab's address is readable without more permissions.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-annotations") {
    return;
  }

  let site = "";
  try {
    const url = new URL(tab?.url || "");
    site = /^https?:$/.test(url.protocol) ? url.hostname : "";
  } catch (_error) {
    return;
  }
  if (!site) {
    return;
  }

  const { pausedSites } = await extension.storage.getSettings();
  const next = pausedSites.includes(site)
    ? pausedSites.filter((paused) => paused !== site)
    : [...pausedSites, site];
  // Content scripts listen for settings changes and update the page.
  await extension.storage.setSettings({ pausedSites: next });
});
