// CC-CEDICT (Chinese–English), read line by line as it downloads.
//
//   傳統 传统 [chuan2 tong3] /tradition/traditional/convention/
//
// Lines starting with # are comments; "#! date=..." gives the file's date.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const LINE = /^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.*)\/\s*$/;

  // Pinyin inside a gloss ("CL:個|个[ge4]") gets tone marks too.
  function tidyGloss(gloss) {
    return gloss.replace(/\[([^\]]+)\]/g, (_match, pinyin) => `[${extension.cjk.pinyinMarks(pinyin)}]`);
  }

  function parseLine(line) {
    const match = LINE.exec(line);
    if (!match) {
      return null;
    }
    const glosses = match[4].split("/").map((gloss) => gloss.trim()).filter(Boolean).map(tidyGloss);
    if (!glosses.length) {
      return null;
    }
    return {
      t: match[1],
      s: match[2],
      p: extension.cjk.pinyinMarks(match[3]),
      g: glosses
    };
  }

  // A reader for the streamed file: push text chunks, get entries back.
  function createReader() {
    let buffer = "";
    const info = { date: "" };

    function take(lines, entries) {
      lines.forEach((line) => {
        if (line.startsWith("#")) {
          const date = /^#!\s*date=(\S+)/.exec(line);
          if (date) {
            info.date = date[1];
          }
          return;
        }
        const entry = parseLine(line.replace(/\r$/, ""));
        if (entry) {
          entries.push(entry);
        }
      });
    }

    return {
      info,
      push(chunk) {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop();
        const entries = [];
        take(lines, entries);
        return entries;
      },
      end() {
        const entries = [];
        take([buffer], entries);
        buffer = "";
        return entries;
      }
    };
  }

  // The forms a word can be found by: simplified and traditional.
  function headwords(entry) {
    return entry.t === entry.s ? [entry.s] : [entry.s, entry.t];
  }

  // What the definition box shows for one entry, for the word as written.
  function present(entry, term) {
    const other = term === entry.t ? entry.s : entry.t;
    return {
      dictionaryId: "cc-cedict",
      dictionaryLabel: "CC-CEDICT",
      headword: term,
      reading: entry.p,
      glosses: entry.g,
      notes: other && other !== term ? `${term === entry.t ? "Simplified" : "Traditional"}: ${other}` : ""
    };
  }

  extension.cedict = { parseLine, createReader, headwords, present };
})();
