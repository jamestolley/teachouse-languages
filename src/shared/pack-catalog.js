// The languages Teahouse can read, and where each one's dictionary comes from.
//
// Tibetan's dictionaries ship inside the extension and are free. Chinese and
// Japanese are downloaded from their publishers when the reader turns the
// language on, so the extension package holds none of their data; "tier"
// marks which languages are free and which are meant to be unlocked later.
// No payment or unlock check exists yet: every language can be turned on.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const JMDICT_LANGUAGES = {
    en: "eng",
    de: "ger",
    fr: "fre",
    ru: "rus",
    es: "spa",
    nl: "dut",
    hu: "hun",
    sl: "slv",
    sv: "swe"
  };

  // Where downloaded voices are served from. The files are Meta's MMS voice
  // converted to ONNX (see docs/tibetan-voice.md); nothing else is fetched.
  const VOICE_BASE_URL = "https://huggingface.co/teahouse-languages/mms-tts-bod-onnx/resolve/main/";

  const packs = {
    bo: {
      id: "bo",
      name: "Tibetan",
      nativeName: "བོད་ཡིག",
      tier: "free",
      source: "bundled",
      // The same credits as NOTICE and the options page.
      dictionaries: [
        { name: "Botok wordlists", by: "Esukhia / OpenPecha", license: "CC BY 4.0", licenseUrl: "https://github.com/Esukhia/botok-data" },
        { name: "84000 glossary", by: "84000: Translating the Words of the Buddha", license: "CC BY 4.0", licenseUrl: "https://read.84000.co/glossary/downloads.html" },
        { name: "Hopkins dictionary", by: "Jeffrey Hopkins / Dharma Drum Buddhist College", license: "CC BY-SA 3.0", licenseUrl: "https://glossaries.dila.edu.tw/data/hopkins.dila.pdf" },
        { name: "ACTib POS lexicon", by: "Annotated Corpus of Classical Tibetan / Esukhia bo-pos", license: "CC BY 4.0", licenseUrl: "https://doi.org/10.5281/zenodo.822537" },
        { name: "SOAS POS lexicon", by: "SOAS POS-tagged corpus of Classical Tibetan / Esukhia bo-pos", license: "CC BY 4.0", licenseUrl: "https://doi.org/10.5281/zenodo.574878" }
      ],
      definitionLanguages: ["en"],
      // A voice that reads Tibetan words aloud, downloaded when turned on in
      // Options. Free, like the rest of Tibetan; its licence allows no
      // commercial use, so it must stay out of any paid plan.
      voice: {
        approxDownloadMb: 114,
        baseUrl: VOICE_BASE_URL,
        // config.json gives the sample rate; model.onnx is nearly all of it.
        files: ["config.json", "vocab.json", "tokenizer_config.json", "model.onnx"],
        permissions: ["https://huggingface.co/*", "https://*.hf.co/*"],
        credit: {
          name: "MMS text-to-speech, Tibetan voice",
          by: "Meta AI (Massively Multilingual Speech)",
          license: "CC BY-NC 4.0",
          licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/",
          url: "https://huggingface.co/facebook/mms-tts-bod"
        }
      }
    },
    zh: {
      id: "zh",
      name: "Chinese",
      nativeName: "中文",
      tier: "paid",
      source: "download",
      // About 4 MB to download and 120,000 entries.
      approxDownloadMb: 4,
      download: () => ({
        urls: ["https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"],
        format: "cedict"
      }),
      permissions: ["https://www.mdbg.net/*"],
      dictionaries: [
        {
          name: "CC-CEDICT",
          by: "MDBG and the CC-CEDICT contributors",
          license: "CC BY-SA 4.0",
          licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
          url: "https://cc-cedict.org/wiki/"
        }
      ],
      definitionLanguages: ["en"],
      // Downloaded again when older than this, to pick up corrections.
      refreshDays: 30
    },
    ja: {
      id: "ja",
      name: "Japanese",
      nativeName: "日本語",
      tier: "paid",
      source: "download",
      approxDownloadMb: 10,
      // English comes from the English-only file; other definition languages
      // need the full file, which is about twice the size.
      download: (definitionLanguage) => {
        const file = definitionLanguage && definitionLanguage !== "en" ? "JMdict.gz" : "JMdict_e.gz";
        return {
          urls: [`https://ftp.edrdg.org/pub/Nihongo/${file}`, `http://ftp.edrdg.org/pub/Nihongo/${file}`],
          format: "jmdict",
          glossLanguage: JMDICT_LANGUAGES[definitionLanguage] || "eng"
        };
      },
      permissions: ["*://ftp.edrdg.org/*"],
      dictionaries: [
        {
          name: "JMdict",
          by: "the Electronic Dictionary Research and Development Group (EDRDG)",
          license: "CC BY-SA 4.0",
          licenseUrl: "https://www.edrdg.org/edrdg/licence.html",
          url: "https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project",
          // The acknowledgement the EDRDG licence asks for, in its own words.
          statement: "This software uses the JMdict dictionary files. These files are the property of the Electronic Dictionary Research and Development Group, and are used in conformance with the Group's licence."
        }
      ],
      definitionLanguages: Object.keys(JMDICT_LANGUAGES),
      // EDRDG's licence asks for regular updates from the latest file.
      refreshDays: 30
    }
  };

  extension.packCatalog = {
    ids: () => Object.keys(packs),
    get: (id) => packs[id] || null,
    // The downloadable voice for a language, or null.
    voice: (id) => packs[id]?.voice || null
  };
})();
