// JMdict (Japanese, EDRDG), read entry by entry as the XML downloads.
//
// The file is one <JMdict> element of <entry> elements. Its DTD declares an
// entity for every part-of-speech and usage code (&v5k; = "Godan verb with
// 'ku' ending"); the code is kept and the description shown.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  // Word classes, as bits, for matching conjugated forms (deinflect.js).
  const WORD = { V1: 1, V5: 2, VK: 4, VS: 8, ADJ: 16, SURU_NOUN: 32, ANY: 64 };

  function wordBits(pos) {
    let bits = WORD.ANY;
    pos.forEach((code) => {
      if (code === "v1" || code === "v1-s") bits |= WORD.V1;
      else if (code.startsWith("v5")) bits |= WORD.V5;
      else if (code === "vk") bits |= WORD.VK;
      else if (code === "vs-i" || code === "vs-s" || code === "vz") bits |= WORD.VS;
      else if (code === "vs") bits |= WORD.SURU_NOUN;
      else if (code === "adj-i" || code === "adj-ix") bits |= WORD.ADJ;
    });
    return bits;
  }

  const BASIC_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

  function decode(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[\w-]+);/gi, (match, name) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return BASIC_ENTITIES[name] ?? match;
    });
  }

  function all(pattern, text) {
    return Array.from(text.matchAll(pattern), (match) => match[1]);
  }

  // A DTD entity used as an element's value: "&v5k;" -> "v5k".
  function codes(tag, text) {
    return all(new RegExp(`<${tag}>&([\\w.-]+);</${tag}>`, "g"), text);
  }

  function parseEntry(xml, glossLanguage = "eng") {
    const kanji = all(/<keb>([^<]*)<\/keb>/g, xml).map(decode);
    const readings = all(/<reb>([^<]*)<\/reb>/g, xml).map(decode);
    if (!readings.length) {
      return null;
    }

    const senses = { wanted: [], english: [] };
    let carriedPos = [];
    for (const match of xml.matchAll(/<sense>([\s\S]*?)<\/sense>/g)) {
      const body = match[1];
      const pos = codes("pos", body);
      // A sense without its own part of speech takes the previous one's.
      if (pos.length) {
        carriedPos = pos;
      }
      const byLanguage = new Map();
      for (const gloss of body.matchAll(/<gloss(?:\s+([^>]*))?>([^<]*)<\/gloss>/g)) {
        const language = /xml:lang="([a-z]+)"/.exec(gloss[1] || "")?.[1] || "eng";
        if (!byLanguage.has(language)) {
          byLanguage.set(language, []);
        }
        byLanguage.get(language).push(decode(gloss[2]));
      }
      const sense = (glosses) => {
        const item = { p: carriedPos, g: glosses };
        const misc = codes("misc", body);
        if (misc.length) {
          item.m = misc;
        }
        return item;
      };
      if (byLanguage.has(glossLanguage)) {
        senses.wanted.push(sense(byLanguage.get(glossLanguage)));
      }
      if (glossLanguage !== "eng" && byLanguage.has("eng")) {
        senses.english.push(sense(byLanguage.get("eng")));
      }
    }

    // Fall back to English where the chosen language has no definition.
    const chosen = senses.wanted.length ? senses.wanted : senses.english;
    if (!chosen.length) {
      return null;
    }
    const entry = { k: kanji, r: readings, s: chosen };
    if (/<(?:ke|re)_pri>(?:news1|ichi1|spec1|spec2|gai1)<\/(?:ke|re)_pri>/.test(xml)) {
      entry.c = 1;
    }
    if (chosen !== senses.wanted) {
      entry.e = 1;
    }
    return entry;
  }

  // A reader for the streamed file: push text chunks, get entries back.
  function createReader(glossLanguage = "eng") {
    let buffer = "";
    let inBody = false;
    const info = { date: "", entities: {} };

    function readHeader() {
      const start = buffer.indexOf("<JMdict>");
      const header = start === -1 ? buffer : buffer.slice(0, start);
      for (const match of header.matchAll(/<!ENTITY\s+([\w.-]+)\s+"([^"]*)">/g)) {
        info.entities[match[1]] = decode(match[2]);
      }
      const created = /JMdict created:\s*([\d-]+)/.exec(header);
      if (created) {
        info.date = created[1];
      }
      if (start !== -1) {
        inBody = true;
        buffer = buffer.slice(start);
      }
    }

    function drain() {
      const entries = [];
      let cursor = 0;
      for (;;) {
        const open = buffer.indexOf("<entry>", cursor);
        if (open === -1) {
          break;
        }
        const close = buffer.indexOf("</entry>", open);
        if (close === -1) {
          cursor = open;
          break;
        }
        const entry = parseEntry(buffer.slice(open + 7, close), glossLanguage);
        if (entry) {
          entries.push(entry);
        }
        cursor = close + 8;
      }
      buffer = buffer.slice(cursor);
      if (!info.date) {
        const created = /JMdict created:\s*([\d-]+)/.exec(buffer);
        if (created) {
          info.date = created[1];
        }
      }
      return entries;
    }

    return {
      info,
      push(chunk) {
        buffer += chunk;
        if (!inBody) {
          readHeader();
          if (!inBody) {
            return [];
          }
        }
        return drain();
      },
      end() {
        if (!inBody) {
          readHeader();
        }
        const entries = drain();
        buffer = "";
        return entries;
      }
    };
  }

  function headwords(entry) {
    return [...new Set([...entry.k, ...entry.r])];
  }

  function bitsOf(entry) {
    return entry.s.reduce((bits, sense) => bits | wordBits(sense.p), WORD.ANY);
  }

  // Short part-of-speech labels from the DTD text ("Godan verb with 'ku'
  // ending" -> "Godan verb"), so the definition box stays small.
  function posLabel(code, entities) {
    const text = entities?.[code] || code;
    return text.replace(/\s*\(.*?\)\s*/g, " ").replace(/ with '.*' ending.*$/, "").replace(/ - .*$/, "").trim();
  }

  function present(entry, term, entities, inflection) {
    const isKanji = entry.k.includes(term);
    const others = isKanji ? entry.r : entry.k;
    const glosses = entry.s.map((sense, index) => `${entry.s.length > 1 ? `${index + 1}. ` : ""}${sense.g.join(", ")}`);
    const pos = [...new Set(entry.s.flatMap((sense) => sense.p))].slice(0, 3).map((code) => posLabel(code, entities));
    const notes = [];
    if (!isKanji && others.length) {
      notes.push(`Written ${others.slice(0, 3).join("、")}`);
    }
    if (inflection) {
      notes.push(inflection);
    }
    if (pos.length) {
      notes.push(pos.join(", "));
    }
    return {
      dictionaryId: "jmdict",
      dictionaryLabel: entry.e ? "JMdict (English)" : "JMdict",
      headword: term,
      reading: isKanji ? entry.r.slice(0, 3).join("、") : "",
      glosses,
      notes: notes.join(" | "),
      common: Boolean(entry.c)
    };
  }

  extension.jmdict = { WORD, wordBits, parseEntry, createReader, headwords, bitsOf, present, posLabel };
})();
