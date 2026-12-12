// Reads words aloud. Chinese and Japanese use the browser's own voices (Web
// Speech API); nothing is sent anywhere by this file, though some of those
// voices are provided by the operating system or Google. Tibetan uses the
// voice the reader can download in Options, which runs in the background on
// this computer (src/background/voice-store.js).
// A language pack opts in with speechLang (for example "zh-CN" or "bo").
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const synth = globalThis.speechSynthesis;

  // Downloaded voices, by language: { bo: true } once one is installed.
  const downloaded = {};
  const voiceStateKey = extension.constants?.storageKeys?.voiceState || "voiceState";
  function readDownloaded(state) {
    for (const key of Object.keys(downloaded)) delete downloaded[key];
    for (const [language, item] of Object.entries(state || {})) {
      if (item?.installed) downloaded[language] = true;
    }
  }
  try {
    chrome.storage.local.get(voiceStateKey).then((stored) => readDownloaded(stored[voiceStateKey])).catch(() => {});
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes[voiceStateKey]) {
        readDownloaded(changes[voiceStateKey].newValue);
      }
    });
  } catch (_error) {
    // Outside the extension (tests), there are no downloaded voices.
  }

  // One audio context, made on the first click so the browser lets it play.
  let audioContext = null;
  function startAudio() {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return null;
    audioContext = audioContext || new AudioContextClass();
    audioContext.resume?.().catch(() => {});
    return audioContext;
  }

  let playing = null;
  function playPcm(context, sampleRate, base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
    const buffer = context.createBuffer(1, pcm.length || 1, sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < pcm.length; index += 1) {
      channel[index] = pcm[index] / 0x8000;
    }
    playing?.stop();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    playing = source;
  }

  // Must be called from the click, so the audio context may start.
  function speakDownloaded(text, language) {
    const context = startAudio();
    if (!context) return false;
    chrome.runtime.sendMessage({ type: extension.constants.messages.voiceSpeak, language, text })
      .then((response) => {
        if (response?.ok && response.audio) {
          playPcm(context, response.sampleRate, response.audio);
        } else {
          console.warn("[Teahouse:voice] could not read the word aloud", response?.error);
        }
      })
      .catch((error) => console.warn("[Teahouse:voice] could not read the word aloud", error));
    return true;
  }

  let voices = [];
  function loadVoices() {
    voices = synth ? synth.getVoices() : [];
  }
  if (synth) {
    loadVoices();
    // Chrome fills the list a moment after the page loads.
    synth.addEventListener?.("voiceschanged", loadVoices);
  }

  // The best voice for a language tag such as "zh-CN": an exact match first,
  // then any voice for the same language ("zh-TW" for "zh-CN").
  function voiceFor(speechLang) {
    if (!speechLang || !voices.length) return null;
    const want = speechLang.toLowerCase();
    const base = want.split("-")[0];
    const lang = (voice) => String(voice.lang || "").toLowerCase().replace("_", "-");
    return (
      voices.find((voice) => lang(voice) === want && voice.localService) ||
      voices.find((voice) => lang(voice) === want) ||
      voices.find((voice) => lang(voice).split("-")[0] === base) ||
      null
    );
  }

  // Before Chrome has listed its voices, assume it has one for the language;
  // speak() checks again.
  function canSpeak(speechLang) {
    if (speechLang && downloaded[speechLang]) return true;
    // A language whose voice is downloaded in Options has none until then.
    if (extension.packCatalog?.voice?.(speechLang)) return false;
    if (!synth || !speechLang) return false;
    if (!voices.length) loadVoices();
    return !voices.length || Boolean(voiceFor(speechLang));
  }

  function speak(text, speechLang) {
    if (speechLang && downloaded[speechLang]) {
      return Boolean(text) && speakDownloaded(text, speechLang);
    }
    if (!voices.length) loadVoices();
    const voice = voiceFor(speechLang);
    if (!synth || !voice || !text) return false;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = 0.85;
    synth.speak(utterance);
    return true;
  }

  extension.speech = { canSpeak, speak, voiceFor };
})();
