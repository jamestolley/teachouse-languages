// Word splitting for Chinese and Japanese, which are written without spaces.
//
// Both use the downloaded dictionary's headword list, read in shards by
// first character (pack-store.js). `lookup(word)` returns the word's class
// bits (jmdict.js WORD) or 0 when the dictionary doesn't have it.
//
// Chinese: maximum matching in both directions, keeping the split with fewer
// words, then fewer single characters (the usual tie-break for Chinese).
// Japanese: longest match from the left, where each stretch of text is first
// taken back to its dictionary form (deinflect.js), so 食べました is one word
// looked up as 食べる.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const MAX_WORD = 12;

  // Splits a run into stretches of letters and of punctuation.
  function chunks(run) {
    const parts = [];
    let current = "";
    let punctuation = false;
    for (const char of run) {
      const isPunctuation = extension.cjk.isPunctuation(char);
      if (current && isPunctuation !== punctuation) {
        parts.push({ punctuation, text: current });
        current = "";
      }
      punctuation = isPunctuation;
      current += char;
    }
    if (current) {
      parts.push({ punctuation, text: current });
    }
    return parts;
  }

  function word(text, lookupKey, matched, extra) {
    return { type: "word", text, lookupKey, matched, ...extra };
  }

  function forwardMatch(chars, lookup, maxWord) {
    const words = [];
    for (let start = 0; start < chars.length;) {
      let length = Math.min(maxWord, chars.length - start);
      for (; length > 1; length -= 1) {
        if (lookup(chars.slice(start, start + length).join(""))) {
          break;
        }
      }
      words.push(chars.slice(start, start + length).join(""));
      start += length;
    }
    return words;
  }

  function backwardMatch(chars, lookup, maxWord) {
    const words = [];
    for (let end = chars.length; end > 0;) {
      let length = Math.min(maxWord, end);
      for (; length > 1; length -= 1) {
        if (lookup(chars.slice(end - length, end).join(""))) {
          break;
        }
      }
      words.unshift(chars.slice(end - length, end).join(""));
      end -= length;
    }
    return words;
  }

  function singles(words) {
    return words.filter((item) => [...item].length === 1).length;
  }

  function segmentChinese(run, lookup, maxWord = MAX_WORD) {
    const tokens = [];
    chunks(run).forEach((part) => {
      if (part.punctuation) {
        tokens.push({ type: "punctuation", text: part.text });
        return;
      }
      const chars = [...part.text];
      const forward = forwardMatch(chars, lookup, maxWord);
      const backward = backwardMatch(chars, lookup, maxWord);
      const best =
        backward.length < forward.length ||
        (backward.length === forward.length && singles(backward) <= singles(forward))
          ? backward
          : forward;
      best.forEach((text) => tokens.push(word(text, text, Boolean(lookup(text)))));
    });
    return tokens;
  }

  // The dictionary form a stretch of Japanese text can be read as, or null.
  function japaneseMatch(text, lookup, memo) {
    if (memo.has(text)) {
      return memo.get(text);
    }
    const { deinflect, fits, describe } = extension.deinflect;
    const { WORD } = extension.jmdict;
    let found = null;
    for (const candidate of deinflect(text)) {
      const bits = lookup(candidate.term);
      if (bits && fits(candidate, bits)) {
        found = { lookupKey: candidate.term, inflection: describe(candidate.reasons) };
        break;
      }
      // 勉強します -> 勉強する -> the noun 勉強, which takes する.
      if (candidate.rules & WORD.VS && candidate.term.endsWith("する") && candidate.term.length > 2) {
        const noun = candidate.term.slice(0, -2);
        if (lookup(noun) & WORD.SURU_NOUN) {
          found = { lookupKey: noun, inflection: ["with する", describe(candidate.reasons)].filter(Boolean).join(" · ") };
          break;
        }
      }
    }
    memo.set(text, found);
    return found;
  }

  const KATAKANA = /^[\p{Script=Katakana}ー]$/u;

  function segmentJapanese(run, lookup, maxWord = MAX_WORD) {
    const memo = new Map();
    const tokens = [];
    chunks(run).forEach((part) => {
      if (part.punctuation) {
        tokens.push({ type: "punctuation", text: part.text });
        return;
      }
      const chars = [...part.text];
      for (let start = 0; start < chars.length;) {
        let matched = null;
        let length = Math.min(maxWord, chars.length - start);
        for (; length >= 1; length -= 1) {
          matched = japaneseMatch(chars.slice(start, start + length).join(""), lookup, memo);
          if (matched) {
            break;
          }
        }
        if (matched) {
          const text = chars.slice(start, start + length).join("");
          tokens.push(word(text, matched.lookupKey, true, matched.inflection ? { inflection: matched.inflection } : {}));
          start += length;
          continue;
        }
        // Unknown katakana (often a new loanword) stays one word.
        let end = start + 1;
        if (KATAKANA.test(chars[start])) {
          while (end < chars.length && KATAKANA.test(chars[end]) && !japaneseMatch(chars[end], lookup, memo)) {
            end += 1;
          }
        }
        const text = chars.slice(start, end).join("");
        tokens.push(word(text, text, false));
        start = end;
      }
    });
    return tokens;
  }

  // Characters whose shards a run needs: its own, and the first characters
  // a dictionary form can start with when a whole word is replaced
  // (きた -> くる, した -> する).
  function shardKeysFor(runs, language) {
    const keys = new Set();
    runs.forEach((run) => {
      for (const char of run) {
        if (!extension.cjk.isPunctuation(char)) {
          keys.add(char);
        }
      }
    });
    if (language === "ja") {
      ["く", "す", "い", "来", "行", "る", "う"].forEach((char) => keys.add(char));
    }
    return [...keys];
  }

  extension.cjkSegment = { segmentChinese, segmentJapanese, shardKeysFor, chunks, MAX_WORD };
})();
