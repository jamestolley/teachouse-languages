// Text helpers shared by the Chinese and Japanese packs: which characters
// belong to each language, splitting text into runs, and laying tokens back
// over the page's own characters. Used on pages and in the background.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  // 々 (repeat mark) and 〇 (zero) count as Han here.
  const HAN = "\\p{Script=Han}々〇";
  const KANA = "\\p{Script=Hiragana}\\p{Script=Katakana}ー゠";
  // Punctuation kept inside a run, so sentence ends can be found.
  const PUNCTUATION = "。、，．！？；：「」『』（）〔〕【】《》〈〉…‥・～〜";
  const SENTENCE_MARKS = "。！？";

  const hanTest = new RegExp(`[${HAN}]`, "u");
  const kanaTest = new RegExp(`[${KANA}]`, "u");
  const punctuationTest = new RegExp(`^[${PUNCTUATION}]+$`, "u");
  const japaneseTest = new RegExp(`[${HAN}${KANA}]`, "u");

  function runSplitter(letters) {
    const run = new RegExp(`[${letters}${PUNCTUATION}]+`, "gu");
    const letter = new RegExp(`[${letters}]`, "u");
    return (text) => {
      const segments = [];
      let last = 0;
      for (const match of String(text || "").matchAll(run)) {
        // A run of punctuation alone (a stray 「 in English text) stays text.
        if (!letter.test(match[0])) {
          continue;
        }
        if (match.index > last) {
          segments.push({ type: "text", text: text.slice(last, match.index) });
        }
        segments.push({ type: "run", text: match[0] });
        last = match.index + match[0].length;
      }
      if (last < String(text || "").length) {
        segments.push({ type: "text", text: text.slice(last) });
      }
      return segments;
    };
  }

  // Tokens from the background cover the run exactly, in order, so laying
  // them over the page's characters is a walk by length. Anything they don't
  // cover stays plain text.
  function alignTokens(run, tokens) {
    const pieces = [];
    let offset = 0;
    (tokens || []).forEach((token) => {
      const text = String(token?.text || "");
      if (!text || run.slice(offset, offset + text.length) !== text) {
        return;
      }
      pieces.push({ token, text });
      offset += text.length;
    });
    if (offset < run.length) {
      pieces.push({ token: null, text: run.slice(offset) });
    }
    return pieces;
  }

  // CC-CEDICT pinyin ("ni3 hao3", "lu:4") with tone marks ("nǐ hǎo", "lǜ").
  const TONE_MARKS = {
    a: "āáǎàa", e: "ēéěèe", i: "īíǐìi", o: "ōóǒòo", u: "ūúǔùu", "ü": "ǖǘǚǜü",
    A: "ĀÁǍÀA", E: "ĒÉĚÈE", I: "ĪÍǏÌI", O: "ŌÓǑÒO", U: "ŪÚǓÙU", "Ü": "ǕǗǙǛÜ"
  };

  function markSyllable(syllable) {
    const match = /^([a-zA-Zü:Ü]+?)([1-5])$/.exec(syllable);
    if (!match) {
      return syllable.replace(/u:/g, "ü").replace(/U:/g, "Ü");
    }
    const letters = match[1].replace(/u:/g, "ü").replace(/U:/g, "Ü").replace(/v/g, "ü");
    const tone = Number(match[2]) - 1;
    if (tone === 4) {
      return letters;
    }
    // The mark goes on a or e, on the o of "ou", or else on the last vowel.
    let index = letters.search(/[aeAE]/);
    if (index === -1) {
      index = letters.search(/o[uU]|O[uU]/);
    }
    if (index === -1) {
      for (let i = letters.length - 1; i >= 0; i -= 1) {
        if (TONE_MARKS[letters[i]]) {
          index = i;
          break;
        }
      }
    }
    if (index === -1) {
      return letters;
    }
    return letters.slice(0, index) + TONE_MARKS[letters[index]][tone] + letters.slice(index + 1);
  }

  function pinyinMarks(numbered) {
    return String(numbered || "")
      .split(/\s+/)
      .filter(Boolean)
      .map(markSyllable)
      .join(" ");
  }

  extension.cjk = {
    isHan: (char) => hanTest.test(char),
    hasKana: (text) => kanaTest.test(text),
    isPunctuation: (text) => punctuationTest.test(text),
    containsChinese: (text) => hanTest.test(text),
    containsJapanese: (text) => japaneseTest.test(text),
    splitChineseRuns: runSplitter(HAN),
    splitJapaneseRuns: runSplitter(`${HAN}${KANA}`),
    alignTokens,
    pinyinMarks,
    SENTENCE_MARKS,
    sentenceEnd: {
      pattern: new RegExp(`([${SENTENCE_MARKS}]+)`, "u"),
      marks: new RegExp(`[${SENTENCE_MARKS}]+`, "gu"),
      trailing: new RegExp(`[\\s${SENTENCE_MARKS}]+$`, "u"),
      tidy: (sentence) => sentence,
      suffix: "。"
    }
  };
})();
