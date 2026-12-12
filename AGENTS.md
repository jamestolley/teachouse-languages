# Teahouse Languages — Agent Notes

## Development workflow

- Active development and testing target: **Chrome**.
- Do **not** run a full production build (`npm run build`) after every change.
- To test manually, run `npm run build` for a one-time `dist/chrome/` build or `npm run dev` for dev-mode builds.
- Production builds for Edge, Firefox, and store zips are done only when the extension is ready to launch.
- **Commit after every feature change or addition** — one focused commit per feature/fix, rather than batching unrelated work.

## Linting

- ESLint 9 (flat config in `eslint.config.js`) lints `src/` and `tools/`; run it with `npm run lint`.
- Vendored bundles `src/shared/jsewts.js` and `src/shared/ewts-converter.js` are ignored.
- The pre-commit hook runs `npm run lint` first and aborts the commit on any error. Fix lint errors rather than bypassing the hook with `--no-verify`.

## Testing

- `npm test`: syntax check, UI IDs and i18n keys (fast; run on every change).
- `npm run test:lexicon`: the shared lexicon gives the same words and definitions as the in-memory tokenizer, for several dictionary settings (about 25 s).
- `npm run test:store`: the background lexicon store builds once and reads the same answers back from IndexedDB (an in-memory stand-in).
- `npm run test:cjk`: the Chinese and Japanese parsers, deinflection, word splitting and the downloaded-pack store, with a few hand-written dictionary lines and an in-memory IndexedDB (no network).
- `npm run test:voice`: the Tibetan voice store downloads, reads text into sound and removes its files, using ONNX Runtime Web with a tiny hand-made model and in-memory stand-ins (no network). How the real voice sounds is checked by ear.
- `npm run test:chrome`: loads the extension in a real Chromium with Playwright and checks annotation, tooltips, IndexedDB, a second tab, added text, pages without Tibetan, and the extension pages. Needs Playwright and its browser (`npx playwright install chromium`); `HEADED=1` shows the window.
- `node tools/stage-unpacked.js [folder] [chrome|firefox]` lays the extension out for "Load unpacked" without the bundler (`dist/unpacked`, Chrome by default).

## Firefox

- One `manifest.json` serves Chrome, Edge and Firefox. A key that starts with `chromium:` or `firefox:` is kept, without the prefix, only for that browser; the bundler and `tools/stage-unpacked.js` both apply this, and `npm test` checks the result for each browser.
- Chrome gets `background.service_worker` and `options_page`; Firefox gets `background.scripts` (an event page), `options_ui` and `browser_specific_settings.gecko` (add-on id, Firefox 142 or later, no data collection).
- `npx extension build --browser=firefox --no-telemetry` builds `dist/firefox/`. To try it, open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and pick `dist/firefox/manifest.json`.
- Keep user-facing text browser-neutral ("your browser", not "Chrome").
- addons.mozilla.org asks for the source code and build steps with every upload, because the built scripts are bundled and minified. See `docs/firefox-add-ons-listing.md`.

## Tibetan voice

- The speaker button reads Tibetan with Meta's MMS Tibetan voice (`facebook/mms-tts-bod`, CC BY-NC 4.0), which the reader downloads in Options (about 114 MB). Its licence allows no commercial use, so it stays free and out of any paid plan.
- `src/background/voice-store.js` (an ES module, imported by the service worker) downloads the files listed under `voice` in `src/shared/pack-catalog.js`, keeps them in IndexedDB (`teahouse-voices`) and answers `voice-install`, `voice-remove` and `voice-speak`. It runs the model with `onnxruntime-web/wasm` on one thread; the bundler packages the WebAssembly file, so no code is downloaded.
- `src/core/vits-tokenizer.js` turns text into the model's token ids (tested in `tools/test.js`). `src/shared/speech.js` plays the returned 16-bit PCM with an AudioContext started from the click.
- The manifest's `content_security_policy` allows `'wasm-unsafe-eval'` for the packaged WebAssembly.
- Where the files are hosted and how they are made: `docs/tibetan-voice.md`.

## Language packs

Language-specific behaviour (finding the script, sentence ends, Wylie or
pinyin, particle notes) goes through the language packs in `src/languages/`,
reached with `extension.languages.get(id)` for the language a token or word
carries. Don't call `extension.tibetan` directly from new content-script,
tooltip or page code. Tibetan's dictionaries are bundled; Chinese and Japanese
download from their publishers when turned on (`src/background/pack-store.js`).
See `docs/language-packs.md`.

## Versioning

- The patch version is auto-incremented on every commit by `tools/bump-version.js`.
- The local pre-commit hook (`.git/hooks/pre-commit`) runs lint, then the bump, and stages `package.json`, `package-lock.json`, and `manifest.json`.
- Do not manually edit version strings; let the hook handle it to avoid double-bumps.

## Build notes

- `public/data/...` paths in the source `manifest.json` are flattened to `data/...` in `dist/` by the `extension` build tool.
- `dist/` is gitignored and generated by `npx extension build`.
- Extension pages beyond the popup and options (the dictionary, "My words" and first-run welcome pages) live in top-level `pages/`; the build compiles every HTML file there to `dist/<browser>/pages/`. Open them with `chrome.runtime.getURL("pages/<name>.html")` and add each one to the page list in `tools/test.js`.
- `src/background/service-worker.js` (an ES module) opens `pages/welcome.html` on first install only, and owns the shared lexicon: it builds it once per install or update, keeps it in IndexedDB (`src/background/lexicon-store.js`) and answers `lexicon-segment` and `lexicon-lookup` messages. Content scripts never load the dictionaries. The welcome page loads the content-script files directly so its sample text is annotated (content scripts don't run on extension pages).
- Elements marked `data-teahouse-skip` are never annotated.
- Saved words are stored in `chrome.storage.local` under `savedWords` (see `src/shared/wordList.js`); settings stay in `chrome.storage.sync`.

## Websites

- `site/teahouselanguages.com/` is one static brochure site; each language has a subfolder (`tibetan/`, published at `teahouselanguages.com/tibetan/`). There's no build step. Setup for hosting (Cloudflare Pages), email (Cloudflare Email Routing) and the Google Forms is in `site/README.md`.
- The site has one `style.css` and `icon.png` at its top; language pages link to `../style.css`.
- Store listing copy, permission justifications and privacy answers live in `docs/chrome-web-store-listing.md`; keep it in step with features and permissions.
- The Chrome Web Store privacy policy URL is `https://teahouselanguages.com/tibetan/privacy.html`; update that page when the extension's data handling changes.

## Recent changes

- Fixed a runtime `Failed to fetch` error for `curated_glosses.tsv` by adding it to `web_accessible_resources` in `manifest.json`.
- Updated the local `.git/hooks/pre-commit` so it only bumps the patch version via `tools/bump-version.js`; it no longer rebuilds `dist/chrome` automatically.
- Production builds for Edge, Firefox, and store zips are reserved for when we are ready to launch.
