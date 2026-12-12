# Language packs

Teahouse Languages is one extension that reads several languages. Each
language is a pack, and the user chooses which packs are on in Options
(`enabledLanguages`, default `["bo"]`). Everything specific to a language sits
behind its pack, so adding a language means writing a pack and its data, not
changing the content script, the definition box or the dictionary pages.

There are two languages in play:

- **Target language**: the one being read on the page. Any of the enabled
  packs: Tibetan (`bo`), Chinese (`zh`) and Japanese (`ja`) today.
- **Base language**: the one the learner reads definitions and the interface
  in. The interface comes from `_locales/` (16 languages). Tibetan and Chinese
  definitions are in English; Japanese can be in any language JMdict covers
  (the `definitionLanguage` setting).

## Where each pack's dictionary comes from

`src/shared/pack-catalog.js` lists every pack with its tier, size, credits and
where its dictionary comes from:

| Pack | Source | Tier | Dictionary |
| --- | --- | --- | --- |
| `bo` | bundled in `public/data/` | free | botok, 84000, Hopkins and others (see NOTICE) |
| `zh` | downloaded when turned on | `paid` (not enforced) | CC-CEDICT, from www.mdbg.net |
| `ja` | downloaded when turned on | `paid` (not enforced) | JMdict, from ftp.edrdg.org |

Tibetan stays bundled so it works offline the moment the extension is
installed. Chinese and Japanese are fetched straight from their publishers,
so the extension package holds no CC BY-SA dictionary data and the packs that
may later be paid stay apart from the free one. `tier` is only a label for
now: there is no payment code. A paid unlock would check it in
`setLanguageOn` (`src/options/index.js`) before downloading.

Downloads (`src/background/pack-store.js`):

- Options lists only the languages the reader has added; the rest are in
  its "Add a language" list. Adding one asks for the pack's host permission
  (`optional_host_permissions`) in that click, then sends `pack-install`.
  Below the list, "Settings for" shows one added language's own settings at
  a time (`data-language-settings` sections in `src/options/index.html`).
- The service worker streams the file, gunzips it if needed, parses it as it
  arrives (`src/core/cedict.js`, `src/core/jmdict.js`) and writes it to the
  `teahouse-packs` IndexedDB under a fresh generation id. The new generation
  takes over only once it is complete, so a failed update leaves the old
  dictionary in use.
- Progress and results are in `chrome.storage.local` under `packState`;
  Options and content scripts listen for changes; Options shows a progress
  bar while a download runs.
- An `alarms` check twice a day downloads again any pack older than its
  `refreshDays` (30), as the JMdict licence asks. Options also has an
  Update button.
- Credits, the JMdict acknowledgement and the licence notices
  (`public/licenses/`) are on the About page (`pages/about.html`).

Word splitting: Chinese uses bidirectional maximum matching over the
dictionary's headwords; Japanese uses longest match with deinflection
(`src/core/deinflect.js`), so 食べました is looked up as 食べる.

## Reading several languages on one page

`extension.languages.reader(ids, hint)` combines the enabled packs: it splits
text into runs tagged with their language. Text that is only Han characters
goes to Japanese when the page looks Japanese (its `lang`, or kana on it), and to
Chinese otherwise. The content script sets `extension.reading` to this reader
and sends each language's runs to the background with `language`.

## What a pack provides

A pack registers itself with `extension.languages.register({...})`. The
registry (`src/languages/registry.js`) rejects a pack that leaves out a
required field.

| Field | Required | What it is |
| --- | --- | --- |
| `id` | yes | Language code, also the `targetLanguage` setting value (`"bo"`). |
| `name`, `nativeName` | yes | English and native names (`"Tibetan"`, `"བོད་ཡིག"`). |
| `htmlLang` | yes | Value for `lang=` attributes, so the right fonts are used. |
| `translateCode` | no | Source language code for Google Translate. |
| `containsText(text)` | yes | True when text holds this language's script. |
| `splitRuns(text)` | yes | Splits text into `{type, text}` segments; `type` is `"text"` for anything not in this language. |
| `alignTokens(run, tokens)` | yes | Lays the segmenter's tokens over the page's own characters, so annotated text copies exactly as it was. |
| `normalizeLookupKey(text)` | yes | The form used to look a word up and to save it. |
| `sentenceEnd` | yes | `{pattern, marks, trailing, tidy, suffix}`: how sentences end, for "Translate this sentence". |
| `segmenter`, `dictionaries` | no | Which word splitter and dictionaries the background uses. |
| `transliterate`, `fromTransliteration`, `transliterationName` | no | Romanization (Wylie for Tibetan), shown in the definition box and used for search. |
| `pronounce(term)` | no | A pronunciation guide. |
| `grammarNote(term, pos)` | no | Plain-words note on particles and endings (`src/shared/particles.js` for Tibetan). |

Code that handles one word or sentence gets its pack with
`extension.languages.get(id)`, using the language the token or saved word
carries. `extension.languages.current()` is the first enabled pack.

The fields Chinese and Japanese add: `readingName` (what the reading is
called, "Pinyin" or "Reading"), `segmenter` (`"cedict"` or `"jmdict"`).
Tibetan adds `minimumFontSize` and `syllableSeparator`.

## Adding a language

1. Write `src/languages/<id>.js` and load it after `registry.js` in
   `manifest.json` and in each page under `pages/`.
2. Add it to `src/shared/pack-catalog.js`: bundled data under `public/data/`,
   or a download with its URLs, format, host permission (also in
   `optional_host_permissions`) and credits.
3. Provide word splitting and a parser for the dictionary format, and route
   the pack's `language` in `src/background/service-worker.js`.
4. Add the credits to the About page data, NOTICE and a licence notice in
   `public/licenses/` if it downloads.
5. Update `docs/chrome-web-store-listing.md` and the privacy page if the new
   pack changes what the extension does with data.
