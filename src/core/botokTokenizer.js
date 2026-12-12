(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const HASH = "#";
  const TSEK = "\u0f0b";
  const NAMCHE = "\u0f7f";
  const EDGE_MARK_PATTERN =
    /^[\s\u0f0b\u0f0d\u0f0e\u0f0f\u0f10\u0f11\u0f14,.;:!?()"'\u2018\u2019\u201c\u201d]+|[\s\u0f0b\u0f0d\u0f0e\u0f0f\u0f10\u0f11\u0f14,.;:!?()"'\u2018\u2019\u201c\u201d]+$/gu;
  const POPULATION_ORDER = ["words", "words_non_inflected", "words_skrt", "remove"];
  const AFFIX_MAP = {
    "\u0f62": { len: 1, type: "la" },
    "\u0f66": { len: 1, type: "gis" },
    "\u0f60\u0f72": { len: 2, type: "gi" },
    "\u0f60\u0f58": { len: 2, type: "am" },
    "\u0f60\u0f44": { len: 2, type: "ang" },
    "\u0f60\u0f7c": { len: 2, type: "o" },
    "\u0f60\u0f72\u0f60\u0f7c": { len: 4, type: "gi+o" },
    "\u0f60\u0f72\u0f60\u0f58": { len: 4, type: "gi+am" },
    "\u0f60\u0f72\u0f60\u0f44": { len: 4, type: "gi+ang" },
    "\u0f60\u0f7c\u0f60\u0f58": { len: 4, type: "o+am" },
    "\u0f60\u0f7c\u0f60\u0f44": { len: 4, type: "o+ang" }
  };

  const runtime = {
    loadPromise: null,
    pack: null,
    trieCache: new Map()
  };

  function normalizeForm(text) {
    const trimmed = (text || "").trim().replace(EDGE_MARK_PATTERN, "");
    return trimmed.replace(/\u0f0b{2,}/gu, TSEK).replace(/\u0f0b$/u, "");
  }

  function cleanSyllableText(text) {
    return (text || "").replace(/[\u0f0b\s\u0f0d\u0f0e\u0f0f\u0f10\u0f11\u0f14]/gu, "");
  }

  function stripBom(text) {
    return text.replace(/^\ufeff/u, "");
  }

  function cleanDataLines(sourceText) {
    return stripBom(sourceText)
      .split(/\r?\n/u)
      .map((line) => {
        const commentIndex = line.indexOf(HASH);
        return commentIndex >= 0 ? line.slice(0, commentIndex).trim() : line.trim();
      })
      .filter(Boolean);
  }

  function parseDelimitedLine(line, delimiter) {
    return line.split(delimiter).map((cell) => (cell === "" ? null : cell));
  }

  function parseWordRow(line) {
    const rawFields = [null, null, null, null, null];
    const parsed = line.includes("\t")
      ? parseDelimitedLine(line, "\t")
      : line.includes(",")
        ? parseDelimitedLine(line, ",")
        : [line];

    parsed.forEach((cell, index) => {
      rawFields[index] = cell;
    });

    const [form, pos, lemma, sense, freq] = rawFields;
    const normalizedFreq = Number.isFinite(Number(freq)) ? Number(freq) : null;

    return {
      form: form || "",
      pos,
      lemma,
      sense,
      freq: normalizedFreq,
      formKey: normalizeForm(form || "")
    };
  }

  function parseRemoveRow(line) {
    return {
      form: line,
      formKey: normalizeForm(line)
    };
  }

  function isTibetanPunctuation(char) {
    return /[\u0f0d\u0f0e\u0f0f\u0f10\u0f11\u0f14]/u.test(char);
  }

  // The 84000 glossary starts each sense with its kind: <person>, <place>,
  // <text> or <term>. Readers see the kind as a short label after the gloss
  // ("Karuṇā (name)"); <term> is the usual case and gets none. The search
  // index leaves the label out (labels: false). NFC keeps letters such as ṇ
  // whole, so fonts draw the dot under them.
  const GLOSS_KIND_LABELS = { person: "name", place: "place", text: "text title", term: "" };

  function tidyGloss(gloss, labels) {
    const match = /^<([a-z]+)>\s*/.exec(gloss);
    if (!match || !(match[1] in GLOSS_KIND_LABELS)) {
      return gloss;
    }
    const text = gloss.slice(match[0].length).trim();
    const label = GLOSS_KIND_LABELS[match[1]];
    return labels && label && text ? `${text} (${label})` : text;
  }

  function splitGlosses(sense, { labels = true } = {}) {
    return (sense || "")
      .normalize("NFC")
      .split(";")
      .map((gloss) => tidyGloss(gloss.trim(), labels))
      .filter(Boolean);
  }

  function joinNotes(parts) {
    return parts.filter(Boolean).join(" | ");
  }

  function getEnabledDictionaryIds(settings) {
    if (settings && Array.isArray(settings.enabledDictionaries) && settings.enabledDictionaries.length) {
      return settings.enabledDictionaries;
    }

    return extension.defaults.settings.enabledDictionaries;
  }

  function contextInvalidatedError() {
    const err = new Error('Extension context invalidated — reload this page to re-enable Teahouse Languages.');
    err.contextInvalidated = true;
    return err;
  }

  function isContextValid() {
    try {
      return Boolean(chrome?.runtime?.id);
    } catch (_e) {
      return false;
    }
  }

  async function fetchText(path) {
    const url = chrome.runtime.getURL(path);
    let response;
    try {
      response = await fetch(url);
    } catch (err) {
      if (!isContextValid()) {
        throw contextInvalidatedError();
      }
      console.error('[Teahouse:tokenizer] fetch threw for:', path, err);
      throw new Error(`Failed to fetch extension resource: ${path} (${err.message})`);
    }

    if (!response.ok) {
      console.error('[Teahouse:tokenizer] FAILED to load:', path, 'status:', response.status);
      throw new Error(`Failed to load extension resource: ${path}`);
    }

    const text = await response.text();
    return text;
  }

  async function fetchJson(path) {
    const url = chrome.runtime.getURL(path);
    let response;
    try {
      response = await fetch(url);
    } catch (err) {
      if (!isContextValid()) {
        throw contextInvalidatedError();
      }
      console.error('[Teahouse:tokenizer] fetch JSON threw for:', path, err);
      throw new Error(`Failed to fetch extension resource: ${path} (${err.message})`);
    }

    if (!response.ok) {
      console.error('[Teahouse:tokenizer] FAILED to load JSON:', path, 'status:', response.status);
      throw new Error(`Failed to load extension resource: ${path}`);
    }

    return response.json();
  }

  async function loadFileEntries(fileDescriptor, component, category) {
    const text = await fetchText(fileDescriptor.path);
    const rows = cleanDataLines(text);

    return rows
      .map((line) => (category === "remove" ? parseRemoveRow(line) : parseWordRow(line)))
      .filter((entry) => entry.formKey)
      .map((entry) => ({
        ...entry,
        component,
        category,
        dictionaryId: fileDescriptor.dictionaryId || null,
        dictionaryLabel: fileDescriptor.dictionaryLabel || null,
        posOnly: Boolean(fileDescriptor.posOnly),
        posSource: fileDescriptor.posOnly
          ? fileDescriptor.posSource || "corpus"
          : null,
        sourcePath: fileDescriptor.path
      }));
  }

  async function loadComponentFiles(component, filesByCategory = {}) {
    const categoryEntries = await Promise.all(
      Object.entries(filesByCategory).map(async ([category, files]) => {
        const loaded = await Promise.all(
          (files || []).map((fileDescriptor) => loadFileEntries(fileDescriptor, component, category))
        );

        return [category, loaded.flat()];
      })
    );

    return Object.fromEntries(categoryEntries);
  }

  function uniqueCategories(componentMap = {}) {
    const keys = Object.keys(componentMap);
    return [
      ...POPULATION_ORDER.filter((category) => keys.includes(category)),
      ...keys.filter((category) => !POPULATION_ORDER.includes(category) && category !== "rules")
    ];
  }

  class TokChunks {
    constructor(string) {
      this.string = string || "";
    }

    getSyls() {
      const syllables = [];
      let buffer = "";

      for (const char of this.string) {
        if (/\s/u.test(char)) {
          if (buffer) {
            syllables.push(buffer);
            buffer = "";
          }

          continue;
        }

        if (isTibetanPunctuation(char)) {
          if (buffer) {
            syllables.push(buffer);
            buffer = "";
          }

          continue;
        }

        if (char === TSEK) {
          if (buffer) {
            syllables.push(buffer);
            buffer = "";
          }

          continue;
        }

        if (!/[\u0f00-\u0fff]/u.test(char)) {
          if (buffer) {
            syllables.push(buffer);
            buffer = "";
          }

          continue;
        }

        const cleanedChar = cleanSyllableText(char);
        if (!cleanedChar) {
          continue;
        }

        buffer += cleanedChar;
      }

      if (buffer) {
        syllables.push(buffer);
      }

      return syllables;
    }
  }

  function isNestedSolutions(components) {
    return Array.isArray(components) && Array.isArray(components[0]);
  }

  class SylComponents {
    constructor(data) {
      this.dadrag = data.dadrag;
      this.roots = data.roots;
      this.suffixes = data.suffixes;
      this.Csuffixes = data.Csuffixes;
      this.special = data.special;
      this.wazurs = data.wazurs;
      this.exceptions = [...this.special, ...this.wazurs];
      this.ambiguous = data.ambiguous;
      this.m_roots = data.m_roots;
      this.m_exceptions = data.m_exceptions;
      this.m_wazurs = data.m_wazurs;
      this.mingzhis = {
        ...this.m_roots,
        ...this.m_exceptions,
        ...this.m_wazurs
      };
    }

    getParts(syl) {
      if (!this.exceptions.includes(syl) && !Object.prototype.hasOwnProperty.call(this.ambiguous, syl)) {
        const roots = [];
        const suffixes = [];
        const solutions = [];

        [6, 5, 4, 3, 2, 1].forEach((length) => {
          if (syl.length >= length) {
            const candidate = syl.slice(0, length);
            if (Object.prototype.hasOwnProperty.call(this.roots, candidate)) {
              roots.push(candidate);
            }
          }
        });

        if (syl.length > 1) {
          [1, 2, 3, 4, 5].forEach((length) => {
            if (syl.length >= length) {
              const candidate = syl.slice(-length);
              if (this.suffixes.includes(candidate)) {
                suffixes.push(candidate);
              }
            }
          });
        }

        if (roots.length && this.roots[roots[0]] === "C") {
          if (roots[0] === syl) {
            return [roots[0], ""];
          }

          for (const suffix of suffixes) {
            if (this.Csuffixes.includes(suffix) && `${roots[0]}${suffix}` === syl) {
              return [roots[0], suffix];
            }
          }
        }

        if (suffixes.length && roots.length) {
          roots.forEach((root) => {
            suffixes.forEach((suffix) => {
              if (this.roots[root] === "A" && suffix === "\u0f60" && `${root}${suffix}` === syl) {
                return;
              }

              if (`${root}${suffix}` === syl) {
                const exists = solutions.some(
                  ([savedRoot, savedSuffix]) => savedRoot === root && savedSuffix === suffix
                );

                if (!exists) {
                  solutions.push([root, suffix]);
                }
              }
            });
          });

          if (!solutions.length) {
            return null;
          }

          return solutions.length > 1 ? solutions : solutions[0];
        }

        if (roots.length) {
          roots.forEach((root) => {
            if (root === syl && this.roots[root] !== "NB") {
              const exists = solutions.some(
                ([savedRoot, savedSuffix]) => savedRoot === root && savedSuffix === ""
              );

              if (!exists) {
                solutions.push([root, ""]);
              }
            }
          });

          if (!solutions.length) {
            return null;
          }

          return solutions.length > 1 ? solutions : solutions[0];
        }

        return null;
      }

      if (Object.prototype.hasOwnProperty.call(this.ambiguous, syl)) {
        return this.ambiguous[syl];
      }

      return [syl, "x"];
    }

    getMingzhi(syl) {
      let components = this.getParts(syl);

      if (isNestedSolutions(components) || !components) {
        if (syl && syl.endsWith("\u0f51")) {
          components = this.getParts(syl.slice(0, -1));
          if (isNestedSolutions(components) || !components) {
            return null;
          }

          return this.mingzhis[components[0]];
        }

        return null;
      }

      return this.mingzhis[components[0]];
    }

    getInfo(syl) {
      const mingzhi = this.getMingzhi(syl);
      if (!mingzhi) {
        return null;
      }

      if (this.dadrag.includes(syl)) {
        return "dadrag";
      }

      const thamePattern = new RegExp(
        `${mingzhi}([\u0fb1\u0fb2\u0fb3\u0fad\u0fb7]?[\u0f72\u0f74\u0f7a\u0f7c]?(\u0f60?[\u0f72\u0f74\u0f7c]?\u0f62?\u0f66?|(\u0f60[\u0f58\u0f44])|(\u0f60\u0f7c\u0f60[\u0f58\u0f44])|(\u0f60\u0f72\u0f60[\u0f7c\u0f58\u0f44])))$`,
        "u"
      );

      if (thamePattern.test(syl)) {
        return "thame";
      }

      return syl;
    }

    isThame(syl) {
      return this.getInfo(syl) === "thame";
    }
  }

  function endsWithAnyDisallowedSuffix(syl) {
    return ["\u0f62", "\u0f66", "\u0f60\u0f72", "\u0f60\u0f7c", "\u0f58", "\u0f44"].some(
      (ending) => syl.length > ending.length && syl.endsWith(ending)
    );
  }

  class BoSyl extends SylComponents {
    constructor(data) {
      super(data);
      this.affixes = AFFIX_MAP;
    }

    isAffixable(syl) {
      if (!this.isThame(syl)) {
        return false;
      }

      return !endsWithAnyDisallowedSuffix(syl);
    }

    getAllAffixed(syl) {
      if (!this.isAffixable(syl)) {
        return null;
      }

      let normalizedSyllable = syl;
      let aa = false;

      if (normalizedSyllable.endsWith("\u0f60") && normalizedSyllable.length > 1) {
        normalizedSyllable = normalizedSyllable.slice(0, -1);
        aa = true;
      }

      return Object.entries(this.affixes).map(([affix, metadata]) => [
        `${normalizedSyllable}${affix}`,
        {
          ...metadata,
          aa
        }
      ]);
    }
  }

  class Node {
    constructor(label = null, leaf = false, data = null) {
      this.label = label;
      this.leaf = leaf;
      this.data = data || { _: {} };
      this.children = Object.create(null);
    }

    addChild(key, leaf = false) {
      this.children[key] = new Node(key, leaf);
    }

    isMatch() {
      return this.leaf;
    }
  }

  class BasicTrie {
    constructor() {
      this.head = new Node();
    }

    add(word, data = null) {
      let currentNode = this.head;
      let wordFinished = true;
      let index = 0;

      for (index = 0; index < word.length; index += 1) {
        const part = word[index];

        if (Object.prototype.hasOwnProperty.call(currentNode.children, part)) {
          currentNode = currentNode.children[part];
        } else {
          wordFinished = false;
          break;
        }
      }

      if (!wordFinished) {
        while (index < word.length) {
          currentNode.addChild(word[index]);
          currentNode = currentNode.children[word[index]];
          index += 1;
        }
      }

      currentNode.leaf = true;

      if (data) {
        currentNode.data = {
          ...currentNode.data,
          ...data
        };
      }
    }

    walk(part, currentNode = this.head) {
      if (Object.prototype.hasOwnProperty.call(currentNode.children, part)) {
        return currentNode.children[part];
      }

      return null;
    }

    addData(word, data) {
      if (!word || !word.length) {
        return false;
      }

      let currentNode = this.head;

      for (const syllable of word) {
        if (Object.prototype.hasOwnProperty.call(currentNode.children, syllable)) {
          currentNode = currentNode.children[syllable];
        } else {
          return false;
        }
      }

      if (!currentNode.leaf) {
        return false;
      }

      if (!Array.isArray(currentNode.data.senses)) {
        currentNode.data.senses = [];
      }

      return this.addMeaning(currentNode.data.senses, data);
    }

    addMeaning(meanings, meaning) {
      if (meanings.length) {
        for (const existingMeaning of meanings) {
          if (this.isDiffMeaning(meaning, existingMeaning)) {
            meanings.push(meaning);
            return true;
          }
        }

        return false;
      }

      meanings.push(meaning);
      return true;
    }

    isDiffMeaning(left, right) {
      return Object.entries(left).some(
        ([key, value]) => !Object.prototype.hasOwnProperty.call(right, key) || right[key] !== value
      );
    }

    deactivate(word) {
      let currentNode = this.head;

      for (const syllable of word) {
        if (Object.prototype.hasOwnProperty.call(currentNode.children, syllable)) {
          currentNode = currentNode.children[syllable];
        } else {
          return false;
        }
      }

      currentNode.leaf = false;
      return true;
    }
  }

  class BrowserTrie extends BasicTrie {
    constructor(boSyl, pack, profile) {
      super();
      this.boSyl = boSyl;
      this.pack = pack;
      this.profile = profile;
      this.tmpInflected = new Map();
      this.head.data._.profile = profile;
      this.populate(pack.dictionary);
      this.populate(pack.adjustments);
      this.tmpInflected = new Map();
    }

    populate(componentEntries = {}) {
      uniqueCategories(componentEntries).forEach((category) => {
        (componentEntries[category] || []).forEach((entry) => {
          this.addEntry(entry, category);
        });
      });
    }

    addEntry(entry, category) {
      if (entry.posOnly) {
        this.inflectAndAddData(entry, category !== "words_non_inflected");
        return;
      }

      if (category === "words") {
        this.inflectAndModify(entry.form);
        this.inflectAndAddData(entry);
        return;
      }

      if (category === "words_non_inflected") {
        this.addNonInflectible(entry.form);
        this.inflectAndAddData(entry, false);
        return;
      }

      if (category === "words_skrt") {
        this.inflectAndModify(entry.form, false, true);
        this.inflectAndAddData(entry);
        return;
      }

      if (category === "remove") {
        this.inflectAndModify(entry.form, true);
      }
    }

    addNonInflectible(word) {
      const syllables = new TokChunks(word).getSyls();

      if (!syllables.length) {
        return null;
      }

      this.add(syllables);
      return syllables;
    }

    inflectAndModify(word, deactivate = false, skrt = false) {
      const inflected = this.getInflected(word);

      if (!inflected) {
        return;
      }

      inflected.forEach(([inflectedWord, data]) => {
        if (deactivate) {
          this.deactivate(inflectedWord);
          return;
        }

        if (skrt) {
          const nextData = data ? { ...data, skrt: true } : { skrt: true };
          this.add(inflectedWord, nextData);
          return;
        }

        this.add(inflectedWord, data || undefined);
      });
    }

    inflectAndAddData(entry, inflect = true) {
      const lemmaSyllables = entry.lemma ? new TokChunks(entry.lemma).getSyls() : null;
      const normalizedLemma = lemmaSyllables ? this.joinSyllables(lemmaSyllables) : null;
      const inflected = inflect ? this.getInflected(entry.form) : [[new TokChunks(entry.form).getSyls(), null]];

      if (!inflected) {
        return;
      }

      inflected.forEach(([inflectedWord, affixData]) => {
        const data = Object.fromEntries(
          Object.entries({
            lemma: normalizedLemma,
            pos: entry.pos,
            freq: entry.freq,
            sense: entry.sense,
            affixed: Boolean(affixData),
            dictionaryId: entry.dictionaryId,
            dictionaryLabel: entry.dictionaryLabel,
            posOnly: entry.posOnly,
            posSource: entry.posSource,
            sourcePath: entry.sourcePath
          }).filter(([, value]) => value !== null && value !== undefined && value !== "")
        );

        this.addData(inflectedWord, data);
      });
    }

    getInflected(word) {
      if (this.tmpInflected.has(word)) {
        return this.tmpInflected.get(word);
      }

      const syllables = new TokChunks(word).getSyls();
      if (!syllables.length) {
        return null;
      }

      const inflected = [[syllables, null]];
      const affixed = this.boSyl.getAllAffixed(syllables.at(-1));

      if (affixed) {
        affixed.forEach(([inflectedSyllable, data]) => {
          inflected.push([[...syllables.slice(0, -1), inflectedSyllable], { affixation: data }]);
        });
      }

      this.tmpInflected.set(word, inflected);
      return inflected;
    }

    joinSyllables(syllables) {
      return syllables.map((syllable) => (syllable.endsWith(NAMCHE) ? syllable : `${syllable}${TSEK}`)).join("");
    }
  }

  function buildRunUnits(run, offset = 0) {
    const units = [];
    let buffer = "";
    let bufferStart = offset;

    function flushBuffer(endOffset) {
      if (!buffer) {
        return;
      }

      units.push({
        type: "syllable",
        text: buffer,
        cleanText: cleanSyllableText(buffer),
        start: bufferStart,
        end: endOffset
      });
      buffer = "";
    }

    for (let index = 0; index < run.length; index += 1) {
      const char = run[index];
      const absoluteIndex = offset + index;

      if (/\s/u.test(char)) {
        flushBuffer(absoluteIndex);
        units.push({
          type: "space",
          text: char,
          start: absoluteIndex,
          end: absoluteIndex + 1
        });
        continue;
      }

      if (isTibetanPunctuation(char)) {
        flushBuffer(absoluteIndex);
        units.push({
          type: "punctuation",
          text: char,
          start: absoluteIndex,
          end: absoluteIndex + 1
        });
        continue;
      }

      if (!buffer) {
        bufferStart = absoluteIndex;
      }

      buffer += char;

      if (char === TSEK) {
        flushBuffer(absoluteIndex + 1);
      }
    }

    flushBuffer(offset + run.length);
    return units;
  }

  function joinSurfaceSyllables(syllables) {
    return syllables.map((syllable) => syllable.text).join("");
  }

  function findLongestMatch(syllables, startIndex, trie) {
    let currentNode = trie.head;
    let bestMatch = null;

    for (let endIndex = startIndex; endIndex < syllables.length; endIndex += 1) {
      currentNode = trie.walk(syllables[endIndex].cleanText, currentNode);

      if (!currentNode) {
        break;
      }

      if (currentNode.isMatch()) {
        bestMatch = {
          endIndex,
          node: currentNode
        };
      }
    }

    return bestMatch;
  }

  // Lexicon senses are trimmed, so they carry the full sense's key count.
  function senseKeyCount(sense) {
    return typeof sense.keyCount === "number" && typeof sense.id === "number" ? sense.keyCount : Object.keys(sense).length;
  }

  function chooseDefaultSense(senses) {
    const affixed = [];
    const nonAffixed = [];
    const noAffixFlag = [];

    senses.forEach((sense) => {
      if (Object.prototype.hasOwnProperty.call(sense, "affixed")) {
        if (sense.affixed) {
          affixed.push(sense);
        } else {
          nonAffixed.push(sense);
        }

        return;
      }

      noAffixFlag.push(sense);
    });

    const group = nonAffixed.length ? nonAffixed : noAffixFlag.length ? noAffixFlag : affixed;
    if (!group.length) {
      return null;
    }

    return [...group].sort((left, right) => senseKeyCount(right) - senseKeyCount(left))[0];
  }

  const POS_SOURCE_RANK = {
    override: 0,
    gloss: 2,
    soas: 3,
    corpus: 4
  };

  function sensePosRank(sense) {
    if (sense.posSource === "override") {
      return POS_SOURCE_RANK.override;
    }
    if (!sense.posOnly) {
      return 1; // explicit dictionary tag
    }
    return POS_SOURCE_RANK[sense.posSource] ?? 5;
  }

  function collectPosInfo(senses) {
    const ranked = [];
    senses.forEach((sense, index) => {
      if (sense.pos) {
        ranked.push({ pos: sense.pos, rank: sensePosRank(sense), index });
      }
    });
    ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);

    const posList = [];
    for (const item of ranked) {
      if (!posList.includes(item.pos)) {
        posList.push(item.pos);
      }
    }

    return {
      pos: posList[0] || null,
      posList,
      posInferred: ranked.length > 0 && ranked[0].rank > 1
    };
  }

  // match is { endIndex, senses } from a matcher, or null for an unknown
  // syllable.
  function createWordToken(syllables, match) {
    const surfaceText = joinSurfaceSyllables(syllables);
    const formKey = normalizeForm(surfaceText);
    const senses = match && Array.isArray(match.senses) ? match.senses : [];
    const defaultSense = chooseDefaultSense(senses);
    const posInfo = collectPosInfo(senses);

    return {
      type: "word",
      text: formKey || surfaceText,
      surfaceText,
      lookupKey: normalizeForm(defaultSense?.lemma || formKey || surfaceText),
      matched: Boolean(match),
      start: syllables[0].start,
      end: syllables[syllables.length - 1].end,
      lemma: defaultSense?.lemma || null,
      pos: posInfo.pos,
      posList: posInfo.posList,
      posInferred: posInfo.posInferred,
      senses
    };
  }

  function isTibetanDigitRun(text) {
    return /^[\u0f20-\u0f29]+$/u.test(text || "");
  }

  function tibetanDigitsToArabic(text) {
    return (text || "").replace(/[\u0f20-\u0f29]/gu, (char) =>
      String(char.charCodeAt(0) - 0x0f20)
    );
  }

  function createNumberToken(syllables) {
    const surfaceText = joinSurfaceSyllables(syllables);
    const digitText = syllables.map((syllable) => syllable.cleanText).join("");
    const arabic = tibetanDigitsToArabic(digitText);

    return {
      type: "word",
      text: digitText,
      surfaceText,
      lookupKey: digitText,
      matched: true,
      start: syllables[0].start,
      end: syllables[syllables.length - 1].end,
      lemma: digitText,
      pos: "NUM",
      posList: ["NUM"],
      posInferred: false,
      senses: [
        {
          sense: `${arabic} (Tibetan numeral ${digitText})`,
          pos: "NUM",
          dictionaryId: "tibetan-numerals",
          dictionaryLabel: "Tibetan numerals"
        }
      ]
    };
  }

  // The in-memory matcher: walks the trie from a start syllable and returns
  // the longest dictionary word there with a copy of its senses.
  function trieMatcher(trie) {
    return (syllables, startIndex) => {
      const match = findLongestMatch(syllables, startIndex, trie);
      if (!match) {
        return null;
      }
      const trieData = match.node.data ? structuredClone(match.node.data) : { _: {} };
      return { endIndex: match.endIndex, senses: Array.isArray(trieData.senses) ? trieData.senses : [] };
    };
  }

  function tokenizeSyllableGroup(syllables, matcher) {
    const tokens = [];
    let index = 0;

    while (index < syllables.length) {
      if (isTibetanDigitRun(syllables[index].cleanText)) {
        let endIndex = index;
        while (
          endIndex < syllables.length &&
          isTibetanDigitRun(syllables[endIndex].cleanText)
        ) {
          endIndex += 1;
        }
        tokens.push(createNumberToken(syllables.slice(index, endIndex)));
        index = endIndex;
        continue;
      }

      const match = matcher(syllables, index);

      if (match) {
        tokens.push(createWordToken(syllables.slice(index, match.endIndex + 1), match));
        index = match.endIndex + 1;
        continue;
      }

      tokens.push(createWordToken([syllables[index]], null));
      index += 1;
    }

    return tokens;
  }

  function tokenizeRun(run, matcher) {
    const units = buildRunUnits(run, 0);
    const tokens = [];
    let syllables = [];

    function flushSyllables() {
      if (!syllables.length) {
        return;
      }

      tokens.push(...tokenizeSyllableGroup(syllables, matcher));
      syllables = [];
    }

    units.forEach((unit) => {
      if (unit.type === "syllable") {
        syllables.push(unit);
        return;
      }

      flushSyllables();
      tokens.push({
        type: unit.type,
        text: unit.text,
        start: unit.start,
        end: unit.end
      });
    });

    flushSyllables();
    return tokens;
  }

  function filterComponent(componentEntries = {}, enabledDictionaryIds) {
    const filtered = Object.create(null);

    Object.entries(componentEntries).forEach(([category, entries]) => {
      filtered[category] = (entries || []).filter(
        (entry) => !entry.dictionaryId || enabledDictionaryIds.has(entry.dictionaryId)
      );
    });

    return filtered;
  }

  function getTrieForSettings(settings) {
    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const cacheKey = [...enabledDictionaryIds].sort().join("|") || "__default__";

    if (!runtime.trieCache.has(cacheKey)) {
      runtime.trieCache.set(
        cacheKey,
        new BrowserTrie(
          runtime.pack.boSyl,
          {
            dictionary: filterComponent(runtime.pack.dictionary, enabledDictionaryIds),
            adjustments: filterComponent(runtime.pack.adjustments, enabledDictionaryIds)
          },
          runtime.pack.profile
        )
      );
    }

    return runtime.trieCache.get(cacheKey);
  }

  async function loadPack() {
    const manifest = extension.botokPackManifest;

    if (!manifest) {
      throw new Error("Botok pack manifest is missing.");
    }

    const [sylComponents, dictionary, adjustments] = await Promise.all([
      fetchJson(manifest.resources.sylComponents),
      loadComponentFiles("dictionary", manifest.files.dictionary),
      loadComponentFiles("adjustments", manifest.files.adjustments)
    ]);

    runtime.pack = {
      profile: manifest.profile,
      catalog: manifest.dictionaryCatalog,
      dictionary,
      adjustments,
      boSyl: new BoSyl(sylComponents)
    };
    runtime.trieCache.clear();
    return runtime.pack;
  }

  async function ensureReady() {
    if (runtime.pack) {
      return runtime.pack;
    }

    if (!runtime.loadPromise) {
      runtime.loadPromise = loadPack().catch((error) => {
        runtime.loadPromise = null;
        throw error;
      });
    }

    return runtime.loadPromise;
  }

  function getDictionaryLabel(entry) {
    if (entry.dictionaryLabel) {
      return entry.dictionaryLabel;
    }

    const catalog = runtime.pack?.catalog || extension.botokPackManifest?.dictionaryCatalog;
    if (entry.dictionaryId && catalog?.[entry.dictionaryId]?.label) {
      return catalog[entry.dictionaryId].label;
    }

    return "Botok Demo Pack";
  }

  // Headword index shared by tooltip lookups and the dictionary page.
  // Built lazily on first use: entries are grouped under both their form and
  // their lemma (preserving pack order), and every gloss is flattened into a
  // lowercase list for English reverse search.
  function getSearchIndex() {
    if (runtime.searchIndex?.pack === runtime.pack) {
      return runtime.searchIndex;
    }

    const byKey = new Map();
    const byForm = new Map();
    const glosses = [];

    function push(map, key, entry) {
      if (!map.has(key)) {
        map.set(key, []);
      }
      const list = map.get(key);
      if (list[list.length - 1] !== entry) {
        list.push(entry);
      }
    }

    [runtime.pack.dictionary, runtime.pack.adjustments].forEach((componentEntries) => {
      Object.entries(componentEntries || {}).forEach(([category, entries]) => {
        if (category === "remove") {
          return;
        }

        (entries || []).forEach((entry) => {
          push(byForm, entry.formKey, entry);
          push(byKey, entry.formKey, entry);
          const lemmaKey = normalizeForm(entry.lemma || "");
          if (lemmaKey) {
            push(byKey, lemmaKey, entry);
          }

          if (!entry.posOnly) {
            splitGlosses(entry.sense, { labels: false }).forEach((gloss) => {
              glosses.push({ headword: entry.formKey, dictionaryId: entry.dictionaryId, text: gloss.toLowerCase() });
            });
          }
        });
      });
    });

    runtime.searchIndex = {
      pack: runtime.pack,
      byKey,
      byForm,
      headwords: [...byForm.keys()].sort(),
      glosses
    };
    return runtime.searchIndex;
  }

  function isEnabledEntry(entry, enabledDictionaryIds) {
    return !entry.dictionaryId || enabledDictionaryIds.has(entry.dictionaryId);
  }

  function headwordFreq(headword, enabledDictionaryIds) {
    const entries = getSearchIndex().byForm.get(headword) || [];
    return entries.reduce(
      (max, entry) => (isEnabledEntry(entry, enabledDictionaryIds) && entry.freq > max ? entry.freq : max),
      0
    );
  }

  function describeHeadword(headword, settings) {
    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const forms = (getSearchIndex().byForm.get(headword) || []).filter((entry) =>
      isEnabledEntry(entry, enabledDictionaryIds)
    );

    return {
      headword,
      entries: lookupFromPack(headword, settings),
      ...collectPosInfo(forms)
    };
  }

  function searchTibetan(term, settings, limit = 40) {
    if (!runtime.pack) {
      return [];
    }

    const key = normalizeForm(term);
    if (!key) {
      return [];
    }

    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const { headwords } = getSearchIndex();
    const prefix = key + TSEK;
    let low = 0;
    let high = headwords.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (headwords[mid] < prefix) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    const candidates = [];
    for (let i = low; i < headwords.length && candidates.length < 3000 && headwords[i].startsWith(prefix); i += 1) {
      candidates.push(headwords[i]);
    }

    const ranked = candidates
      .map((headword) => ({
        headword,
        syllables: headword.split(TSEK).length,
        freq: headwordFreq(headword, enabledDictionaryIds)
      }))
      .sort((a, b) => a.syllables - b.syllables || b.freq - a.freq || a.headword.localeCompare(b.headword));

    const results = [];
    for (const headword of [key, ...ranked.map((item) => item.headword)]) {
      if (results.length >= limit) {
        break;
      }
      const result = describeHeadword(headword, settings);
      if (result.entries.length) {
        results.push(result);
      }
    }
    return results;
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Rank English glosses: an exact gloss ("compassion", "to see") beats one
  // that starts with the query, which beats one merely containing it as a word.
  function searchEnglish(text, settings, limit = 40) {
    if (!runtime.pack) {
      return [];
    }

    const query = (text || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (query.length < 2) {
      return [];
    }

    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const wordPattern = new RegExp(`(^|[^\\p{L}])${escapeRegExp(query)}($|[^\\p{L}])`, "u");
    const best = new Map();

    getSearchIndex().glosses.forEach((gloss) => {
      if (!gloss.text.includes(query) || !isEnabledEntry(gloss, enabledDictionaryIds)) {
        return;
      }
      if (!wordPattern.test(gloss.text)) {
        return;
      }

      const core = gloss.text.replace(/^(to|a|an|the)\s+/, "").replace(/[\s.,;:!?]+$/, "");
      const score = core === query || gloss.text === query ? 0 : core.startsWith(query) ? 1 : 2;
      const previous = best.get(gloss.headword);
      if (!previous || score < previous.score || (score === previous.score && gloss.text.length < previous.length)) {
        best.set(gloss.headword, { score, length: gloss.text.length });
      }
    });

    return [...best.entries()]
      .map(([headword, match]) => ({ headword, ...match, freq: headwordFreq(headword, enabledDictionaryIds) }))
      .sort((a, b) => a.score - b.score || b.freq - a.freq || a.length - b.length)
      .slice(0, limit)
      .map((match) => describeHeadword(match.headword, settings))
      .filter((result) => result.entries.length);
  }

  function lookupFromPack(term, settings) {
    if (!runtime.pack) {
      return [];
    }

    return lookupInEntries(term, settings, getSearchIndex().byKey.get(normalizeForm(term)) || []);
  }

  // Dictionary entries for one headword, from the in-memory search index or
  // from the shared lexicon's entry records.
  function lookupInEntries(term, settings, headwordEntries) {
    const digitText = (term || "").replace(/[\u0f0b\s]/gu, "");
    if (isTibetanDigitRun(digitText)) {
      const arabic = tibetanDigitsToArabic(digitText);
      return [
        {
          dictionaryId: "tibetan-numerals",
          dictionaryLabel: "Tibetan numerals",
          headword: digitText,
          glosses: [`${arabic} — Tibetan numeral`],
          notes: `Each digit maps ༠–༩ to 0–9; this reads as the number ${arabic}.`
        }
      ];
    }

    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const headword = normalizeForm(term);
    const unique = new Map();

    (headwordEntries || []).forEach((entry) => {
      if (entry.dictionaryId && !enabledDictionaryIds.has(entry.dictionaryId)) {
        return;
      }

      if (entry.posOnly) {
        return;
      }

      const matchTargets = [entry.formKey, normalizeForm(entry.lemma || "")].filter(Boolean);
      if (!matchTargets.includes(headword)) {
        return;
      }

      const glosses = splitGlosses(entry.sense);
      const dictionaryId = entry.dictionaryId || "pack-grammar";
      const lemmaNote =
        entry.lemma && normalizeForm(entry.lemma) !== headword
          ? `Lemma: ${normalizeForm(entry.lemma)}`
          : "";
      const notes = joinNotes([lemmaNote, entry.pos ? `POS: ${entry.pos}` : ""]);

      // Gloss-less rows (wordlists, POS/frequency lists) only echo the
      // headword back — not a definition. Keep them for POS data, but
      // don't show them as dictionary entries.
      if (!glosses.length && !lemmaNote) {
        return;
      }

      const normalizedEntry = {
        dictionaryId,
        dictionaryLabel: getDictionaryLabel(entry),
        headword,
        glosses: glosses.length ? glosses : [normalizeForm(entry.lemma)],
        notes
      };
      const key = JSON.stringify(normalizedEntry);
      unique.set(key, normalizedEntry);
    });

    return [...unique.values()];
  }

  // ---- Shared lexicon ------------------------------------------------------
  //
  // Web pages don't load the dictionaries themselves. The background builds
  // this lexicon once from the same pack, keeps it in IndexedDB, and answers
  // each tab with only the records its text needs (see
  // src/background/lexicon-store.js).
  //
  // There is one record per trie path (syllables joined with a tsek), grouped
  // in shards by first syllable. It keeps
  // the events that shaped that node while the whole pack loaded, each tagged
  // with the dictionary that caused it, so any set of enabled dictionaries
  // gives the same words and senses the in-memory trie would:
  //   e: [[seq, "a" (became a word) or "d" (removed), dictionaryId or null], ...]
  //   s: [[seq, sense id], ...]
  // A path that only leads to longer words has empty lists. Senses are shared
  // between paths and stored once by id. They keep only what tokens are built
  // from (lemma, part of speech and where it came from) and the full sense's
  // key count, which the default-sense choice sorts by; the id stands in for
  // the full sense when duplicates are dropped. Glosses are read from the
  // entry records instead.
  const LEXICON_SCHEMA = 1;

  function lexiconKey(syllables) {
    return syllables.join(TSEK);
  }

  class LexiconRecorder extends BrowserTrie {
    // BrowserTrie populates from its constructor, before subclass fields
    // exist, so state is created on first use.
    recorderState() {
      if (!this.lexicon) {
        this.lexicon = { records: new Map(), seq: 0, dictionaryId: null, senseIds: new Map(), senses: new Map() };
      }
      return this.lexicon;
    }

    addEntry(entry, category) {
      this.recorderState().dictionaryId = entry.dictionaryId || null;
      super.addEntry(entry, category);
    }

    add(word) {
      const state = this.recorderState();
      let key = "";
      word.forEach((syllable, index) => {
        key = index ? `${key}${TSEK}${syllable}` : syllable;
        if (!state.records.has(key)) {
          state.records.set(key, { e: [], s: [] });
        }
      });
      state.records.get(key).e.push([state.seq++, "a", state.dictionaryId]);
    }

    deactivate(word) {
      const state = this.recorderState();
      const record = state.records.get(lexiconKey(word));
      if (!record) {
        return false;
      }
      record.e.push([state.seq++, "d", state.dictionaryId]);
      return true;
    }

    addData(word, data) {
      if (!word || !word.length) {
        return false;
      }
      const state = this.recorderState();
      const record = state.records.get(lexiconKey(word));
      if (!record) {
        return false;
      }
      const fingerprint = JSON.stringify(data);
      let id = state.senseIds.get(fingerprint);
      if (id === undefined) {
        id = state.senseIds.size;
        state.senseIds.set(fingerprint, id);
        state.senses.set(id, compactSense(data, id));
      }
      record.s.push([state.seq++, id]);
      return true;
    }
  }

  const COMPACT_SENSE_KEYS = ["lemma", "pos", "affixed", "dictionaryId", "posOnly", "posSource"];

  function compactSense(data, id) {
    const sense = { id, keyCount: Object.keys(data).length };
    COMPACT_SENSE_KEYS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        sense[key] = data[key];
      }
    });
    return sense;
  }

  function isEnabledId(dictionaryId, enabledDictionaryIds) {
    return !dictionaryId || enabledDictionaryIds.has(dictionaryId);
  }

  // Whether the path is a word for these dictionaries, after all events (or
  // only those before beforeSeq).
  function recordIsWord(record, enabledDictionaryIds, beforeSeq = Infinity) {
    let isWord = false;
    for (const [seq, kind, dictionaryId] of record.e || []) {
      if (seq >= beforeSeq) {
        break;
      }
      if (isEnabledId(dictionaryId, enabledDictionaryIds)) {
        isWord = kind === "a";
      }
    }
    return isWord;
  }

  // The senses the in-memory trie would hold: a sense was kept only if its
  // dictionary is on and the path was already a word when it was added.
  function recordSenses(record, enabledDictionaryIds, sensesById) {
    const senses = [];
    const seen = new Set();
    for (const [seq, id] of record.s || []) {
      const sense = sensesById.get(id);
      if (
        sense &&
        !seen.has(sense.id) &&
        isEnabledId(sense.dictionaryId, enabledDictionaryIds) &&
        recordIsWord(record, enabledDictionaryIds, seq)
      ) {
        seen.add(sense.id);
        senses.push(sense);
      }
    }
    return senses;
  }

  // Builds every record from the loaded pack: words (trie paths) and entries
  // (tooltip definitions by headword and lemma, without POS-only rows).
  function buildLexicon(pack = runtime.pack) {
    if (!pack) {
      throw new Error("Botok pack is not loaded.");
    }

    const recorder = new LexiconRecorder(
      pack.boSyl,
      { dictionary: pack.dictionary, adjustments: pack.adjustments },
      pack.profile
    );
    const { records: words, senses } = recorder.recorderState();
    const entries = new Map();

    function push(key, entry) {
      if (!entries.has(key)) {
        entries.set(key, []);
      }
      const list = entries.get(key);
      if (list[list.length - 1] !== entry) {
        list.push(entry);
      }
    }

    [pack.dictionary, pack.adjustments].forEach((componentEntries) => {
      Object.entries(componentEntries || {}).forEach(([category, list]) => {
        if (category === "remove") {
          return;
        }
        (list || []).forEach((entry) => {
          if (entry.posOnly) {
            return;
          }
          const compact = Object.fromEntries(
            Object.entries({
              formKey: entry.formKey,
              lemma: entry.lemma,
              pos: entry.pos,
              sense: entry.sense,
              dictionaryId: entry.dictionaryId,
              dictionaryLabel: entry.dictionaryLabel
            }).filter(([, value]) => value !== null && value !== undefined && value !== "")
          );
          push(entry.formKey, compact);
          const lemmaKey = normalizeForm(entry.lemma || "");
          if (lemmaKey) {
            push(lemmaKey, compact);
          }
        });
      });
    });

    return { wordShards: shardRecords(words), senses, entryShards: shardRecords(entries) };
  }

  function shardKey(key) {
    return key.split(TSEK)[0];
  }

  // Groups records by their first syllable, so a page needs one read per
  // distinct syllable it contains.
  function shardRecords(records) {
    const shards = new Map();
    records.forEach((record, key) => {
      const shard = shardKey(key);
      if (!shards.has(shard)) {
        shards.set(shard, new Map());
      }
      shards.get(shard).set(key, record);
    });
    return shards;
  }

  // Tokens for each run, the same as extension.tokenizer.segment, reading
  // records through the store: getWordShards(firstSyllables) and
  // getSenses(ids), each returning Promise<Map>.
  async function segmentRunsWithLexicon(runs, settings, store) {
    const enabledDictionaryIds = new Set(getEnabledDictionaryIds(settings));
    const firstSyllables = new Set();
    runs.forEach((run) => {
      buildRunUnits(run, 0).forEach((unit) => {
        if (unit.type === "syllable") {
          firstSyllables.add(unit.cleanText);
        }
      });
    });
    const shards = firstSyllables.size ? await store.getWordShards([...firstSyllables]) : new Map();

    function longestWord(syllables, startIndex) {
      const shard = shards.get(syllables[startIndex].cleanText);
      if (!shard) {
        return null;
      }
      let key = null;
      let best = null;
      for (let endIndex = startIndex; endIndex < syllables.length; endIndex += 1) {
        key = key === null ? syllables[endIndex].cleanText : `${key}${TSEK}${syllables[endIndex].cleanText}`;
        const record = shard.get(key);
        if (!record) {
          break;
        }
        if (recordIsWord(record, enabledDictionaryIds)) {
          best = { endIndex, record };
        }
      }
      return best;
    }

    // First pass: which words the runs use, to read only their senses.
    const senseIds = new Set();
    runs.forEach((run) =>
      tokenizeRun(run, (syllables, startIndex) => {
        const best = longestWord(syllables, startIndex);
        (best?.record.s || []).forEach(([, id]) => senseIds.add(id));
        return best ? { endIndex: best.endIndex, senses: [] } : null;
      })
    );
    const sensesById = senseIds.size ? await store.getSenses([...senseIds]) : new Map();

    return runs.map((run) =>
      tokenizeRun(run, (syllables, startIndex) => {
        const best = longestWord(syllables, startIndex);
        return best
          ? { endIndex: best.endIndex, senses: recordSenses(best.record, enabledDictionaryIds, sensesById) }
          : null;
      })
    );
  }

  // Dictionary entries for a term, read through store.getEntryShards.
  async function lookupWithLexicon(terms, settings, store) {
    const keys = terms.map((term) => normalizeForm(term));
    const shardKeys = [...new Set(keys.filter(Boolean).map(shardKey))];
    const shards = shardKeys.length ? await store.getEntryShards(shardKeys) : new Map();
    return terms.map((term, index) =>
      lookupInEntries(term, settings, shards.get(shardKey(keys[index]))?.get(keys[index]) || [])
    );
  }

  // Lets the background free the parsed pack once the lexicon is stored.
  function releasePack() {
    runtime.pack = null;
    runtime.loadPromise = null;
    runtime.searchIndex = null;
    runtime.trieCache.clear();
  }

  extension.lexicon = {
    schema: LEXICON_SCHEMA,
    buildLexicon,
    segmentRuns: segmentRunsWithLexicon,
    lookup: lookupWithLexicon,
    normalizeForm,
    ensurePack: ensureReady,
    releasePack
  };

  extension.botokLookup = {
    ensureReady,
    lookup(term, settings) {
      return lookupFromPack(term, settings);
    },
    searchTibetan,
    searchEnglish
  };

  extension.tokenizer = {
    ensureReady,
    segment(run, settings) {
      if (!runtime.pack) {
        throw new Error("Botok tokenizer used before it was ready.");
      }

      return tokenizeRun(run, trieMatcher(getTrieForSettings(settings)));
    }
  };
})();
