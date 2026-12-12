// Turns text into the token ids a VITS voice model reads (the MMS voices
// from Meta, such as the Tibetan one). It follows the model's own tokenizer
// in Python (VitsTokenizer): characters the voice doesn't know are tried in
// lower case and then dropped, each character is one token, and when
// add_blank is set the token with id 0 goes between characters and at both
// ends. A character that is missing whole but present in parts (such as
// U+0F73, which is U+0F71 U+0F72) is read as its parts.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  // vocab: { character: id }, from the voice's vocab.json.
  // config: the voice's tokenizer_config.json.
  function create(vocab, config = {}) {
    const has = (character) => Object.prototype.hasOwnProperty.call(vocab, character);
    const normalize = config.normalize !== false;
    const addBlank = config.add_blank !== false;

    function characterIds(character) {
      if (has(character)) {
        return [vocab[character]];
      }
      if (normalize && has(character.toLowerCase())) {
        return [vocab[character.toLowerCase()]];
      }
      const parts = [...character.normalize("NFD")];
      if (parts.length > 1 && parts.every(has)) {
        return parts.map((part) => vocab[part]);
      }
      return [];
    }

    function encode(text) {
      const ids = [];
      for (const character of String(text || "")) {
        ids.push(...characterIds(character));
      }
      if (!addBlank || !ids.length) {
        return ids;
      }
      const spaced = [0];
      for (const id of ids) {
        spaced.push(id, 0);
      }
      return spaced;
    }

    return { encode };
  }

  extension.vitsTokenizer = { create };
})();
