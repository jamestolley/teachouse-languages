// Japanese conjugation, undone: from a form on the page (食べさせられなかった)
// back to the forms a dictionary lists (食べる), with what was undone
// ("causative · passive · negative · past").
//
// Each rule replaces an ending. rulesIn is the word class the current form
// must have for the rule to apply (0: only the text as written); rulesOut is
// the class of the form it produces. A candidate matches a dictionary entry
// when the entry has that class (jmdict.js wordBits), or when no rule was
// applied at all.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});
  const { V1, V5, VK, VS, ADJ } = extension.jmdict.WORD;
  // The te-form, as a step inside longer forms (食べている -> 食べて).
  const TE = 128;

  const rules = [];
  function rule(from, to, rulesIn, rulesOut, reason) {
    rules.push({ from, to, rulesIn, rulesOut, reason });
  }

  // Godan rows: dictionary ending, i-stem, a-stem, e-stem, o-stem, te, past.
  const GODAN = [
    ["う", "い", "わ", "え", "お", "って", "った"],
    ["く", "き", "か", "け", "こ", "いて", "いた"],
    ["ぐ", "ぎ", "が", "げ", "ご", "いで", "いだ"],
    ["す", "し", "さ", "せ", "そ", "して", "した"],
    ["つ", "ち", "た", "て", "と", "って", "った"],
    ["ぬ", "に", "な", "ね", "の", "んで", "んだ"],
    ["ぶ", "び", "ば", "べ", "ぼ", "んで", "んだ"],
    ["む", "み", "ま", "め", "も", "んで", "んだ"],
    ["る", "り", "ら", "れ", "ろ", "って", "った"]
  ];

  // Endings shared by every verb class, built from its stems.
  function verbForms(cls) {
    const { dict, out, i, a, te, ta, ba, volitional, imperative, potential, passive, causative } = cls;
    const polite = [
      ["ます", "polite"],
      ["ました", "polite past"],
      ["ません", "polite negative"],
      ["ませんでした", "polite past negative"],
      ["ましょう", "polite volitional"],
      ["まして", "polite te-form"]
    ];
    polite.forEach(([ending, reason]) => rule(`${i}${ending}`, dict, 0, out, reason));
    rule(`${i}たい`, dict, ADJ, out, "want to");
    rule(`${i}たがる`, dict, V5, out, "wants to");
    rule(`${i}ながら`, dict, 0, out, "while");
    rule(`${i}なさい`, dict, 0, out, "polite command");
    rule(`${i}そう`, dict, 0, out, "looks like");
    rule(`${i}すぎる`, dict, V1, out, "too much");
    rule(`${i}やすい`, dict, ADJ, out, "easy to");
    rule(`${i}にくい`, dict, ADJ, out, "hard to");
    if (i) {
      rule(i, dict, 0, out, "stem");
    }
    rule(`${a}ない`, dict, ADJ, out, "negative");
    rule(`${a}ず`, dict, 0, out, "negative");
    rule(`${a}ずに`, dict, 0, out, "without");
    rule(`${a}ぬ`, dict, 0, out, "negative");
    rule(te, dict, TE, out, "te-form");
    rule(ta, dict, 0, out, "past");
    rule(`${ta}ら`, dict, 0, out, "if/when");
    rule(`${ta}り`, dict, 0, out, "doing things like");
    rule(ba, dict, 0, out, "if");
    rule(volitional, dict, 0, out, "volitional");
    imperative.forEach((ending) => rule(ending, dict, 0, out, "command"));
    potential.forEach((ending) => rule(ending, dict, V1, out, "can"));
    passive.forEach((ending) => rule(ending, dict, V1, out, "passive"));
    causative.forEach((ending) => rule(ending, dict, V1, out, "causative"));
  }

  verbForms({
    dict: "る", out: V1, i: "", a: "", te: "て", ta: "た", ba: "れば", volitional: "よう",
    imperative: ["ろ", "よ"], potential: ["れる"], passive: ["られる"], causative: ["させる"]
  });
  rule("させられる", "る", V1, V1, "causative passive");

  GODAN.forEach(([dict, i, a, e, o, te, ta]) => {
    verbForms({
      dict, out: V5, i, a, te, ta, ba: `${e}ば`, volitional: `${o}う`,
      imperative: [e], potential: [`${e}る`], passive: [`${a}れる`], causative: [`${a}せる`]
    });
    rule(`${a}す`, dict, V5, V5, "causative");
    rule(`${a}される`, dict, V1, V5, "causative passive");
  });
  // 行く is the one godan verb whose te and past forms break the pattern.
  ["行", "い"].forEach((stem) => {
    rule(`${stem}って`, `${stem}く`, TE, V5, "te-form");
    rule(`${stem}った`, `${stem}く`, 0, V5, "past");
    rule(`${stem}ったら`, `${stem}く`, 0, V5, "if/when");
  });

  verbForms({
    dict: "する", out: VS, i: "し", a: "し", te: "して", ta: "した", ba: "すれば", volitional: "しよう",
    imperative: ["しろ", "せよ"], potential: [], passive: ["される"], causative: ["させる"]
  });
  rule("せず", "する", 0, VS, "negative");
  ["く", "来"].forEach((head) => {
    const ki = head === "く" ? "き" : "来";
    const ko = head === "く" ? "こ" : "来";
    verbForms({
      dict: `${head}る`, out: VK, i: ki, a: ko, te: `${ki}て`, ta: `${ki}た`, ba: `${head}れば`, volitional: `${ko}よう`,
      imperative: [`${ko}い`], potential: [`${ko}られる`, `${ko}れる`], passive: [`${ko}られる`], causative: [`${ko}させる`]
    });
  });

  // Helpers after the te-form, which then conjugate themselves.
  ["て", "で"].forEach((t) => {
    rule(`${t}いる`, t, V1, TE, "-ing");
    rule(`${t}る`, t, V1, TE, "-ing");
    rule(`${t}しまう`, t, V5, TE, "completely");
    rule(`${t}おく`, t, V5, TE, "in advance");
    rule(`${t}ある`, t, V5, TE, "has been done");
    rule(`${t}いく`, t, V5, TE, "going on");
    rule(`${t}くる`, t, VK, TE, "coming to");
    rule(`${t}みる`, t, V1, TE, "try");
    rule(`${t}くれる`, t, V1, TE, "for me");
    rule(`${t}あげる`, t, V1, TE, "for someone");
    rule(`${t}もらう`, t, V5, TE, "have done");
    rule(`${t}ください`, t, 0, TE, "please");
    rule(`${t}も`, t, 0, TE, "even if");
    rule(`${t}は`, t, 0, TE, "if");
  });
  rule("ちゃう", "て", V5, TE, "completely");
  rule("じゃう", "で", V5, TE, "completely");
  rule("とく", "て", V5, TE, "in advance");
  rule("どく", "で", V5, TE, "in advance");

  // i-adjectives.
  rule("かった", "い", 0, ADJ, "past");
  rule("かったら", "い", 0, ADJ, "if/when");
  rule("くない", "い", ADJ, ADJ, "negative");
  rule("くて", "い", 0, ADJ, "te-form");
  rule("ければ", "い", 0, ADJ, "if");
  rule("く", "い", 0, ADJ, "adverb");
  rule("くなる", "い", V5, ADJ, "becoming");
  rule("さ", "い", 0, ADJ, "noun form");
  rule("そう", "い", 0, ADJ, "looks");
  rule("すぎる", "い", V1, ADJ, "too");
  rule("かろう", "い", 0, ADJ, "probably");
  // いい conjugates from よい.
  rule("よかった", "いい", 0, ADJ, "past");
  rule("よくない", "いい", ADJ, ADJ, "negative");
  rule("よくて", "いい", 0, ADJ, "te-form");
  rule("よければ", "いい", 0, ADJ, "if");

  // Longest endings first: fewer, better candidates come out first.
  const byLastChar = new Map();
  rules.forEach((item) => {
    const last = item.from.slice(-1);
    if (!byLastChar.has(last)) {
      byLastChar.set(last, []);
    }
    byLastChar.get(last).push(item);
  });
  byLastChar.forEach((list) => list.sort((left, right) => right.from.length - left.from.length));

  const MAX_RESULTS = 200;

  // Every form `text` could come from, starting with text itself (rules 0).
  function deinflect(text) {
    const results = [{ term: text, rules: 0, reasons: [] }];
    const seen = new Map([[text, 0]]);
    for (let index = 0; index < results.length && results.length < MAX_RESULTS; index += 1) {
      const { term, rules: current, reasons } = results[index];
      const candidates = byLastChar.get(term.slice(-1)) || [];
      for (const item of candidates) {
        if (current !== 0 && (current & item.rulesIn) === 0) {
          continue;
        }
        if (!term.endsWith(item.from) || term.length - item.from.length + item.to.length <= 0) {
          continue;
        }
        const next = term.slice(0, term.length - item.from.length) + item.to;
        if (next.length < 1 || next === term) {
          continue;
        }
        const seenRules = seen.get(next);
        if (seenRules !== undefined && (seenRules & item.rulesOut) === item.rulesOut) {
          continue;
        }
        seen.set(next, (seenRules || 0) | item.rulesOut);
        results.push({ term: next, rules: item.rulesOut, reasons: [item.reason, ...reasons] });
      }
    }
    return results;
  }

  // True when a dictionary word of class `bits` can be the candidate.
  function fits(candidate, bits) {
    if (candidate.rules === 0) {
      return true;
    }
    return (candidate.rules & bits & ~TE) !== 0;
  }

  function describe(reasons) {
    return reasons.filter((reason) => reason !== "stem").join(" · ");
  }

  extension.deinflect = { deinflect, fits, describe, TE };
})();
