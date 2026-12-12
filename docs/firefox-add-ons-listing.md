# Firefox Add-ons (addons.mozilla.org) listing notes

Firefox desktop uses the same code as Chrome. Build it with:

    npx extension build --browser=firefox --zip --no-telemetry

The zip is in `dist/firefox/`.

## What the upload asks for

- **Add-on ID:** `teahouse-languages@teahouselanguages.com` (set in `manifest.json` under `firefox:browser_specific_settings`). It must never change after the first upload.
- **Minimum Firefox version:** 142, the first version where Firefox for Android also reads the data-collection setting (desktop reads it from 140).
- **Data collection:** none. The manifest says so with `data_collection_permissions: { "required": ["none"] }`, which is what Firefox shows at install. Settings and saved words stay in the browser; dictionary downloads only fetch files from their publishers.
- **Source code:** the built scripts are bundled and minified, so each upload needs the source as a zip, with these build steps for the reviewer:
  1. Node.js 20 or later and npm.
  2. `npm ci`
  3. `npx extension build --browser=firefox --no-telemetry`
  4. The result is `dist/firefox/`.
  Leave `node_modules/` and `dist/` out of the source zip.
- **Listing text and privacy policy:** the same as in `chrome-web-store-listing.md` and https://teahouselanguages.com/tibetan/privacy.html.

## How Firefox differs

- **Site access:** Firefox lets people turn off the add-on's access to websites from its menu or the add-ons manager. Pages are annotated only while that access is on.
- **Background:** Firefox runs the background script as an event page, not a service worker. The code is the same.
- **Voices:** for Chinese and Japanese the speaker button uses the voices installed on the computer. Firefox has no online voices, so a language with no installed voice has no speaker button. The downloadable Tibetan voice works the same in Firefox, since the extension runs it itself.
- **Toolbar:** after installing, the add-on sits under the puzzle-piece button; "Pin to Toolbar" in its menu puts it on the toolbar.
