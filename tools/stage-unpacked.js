// Lays out the extension as Chrome loads it, without the bundler:
// the repository files plus public/ copied to the root (the dictionaries
// are fetched as data/..., which the build also puts at the root).
//
//   node tools/stage-unpacked.js [target] [browser]
//   (default: dist/unpacked, chrome)
//
// manifest.json holds keys for both Chrome and Firefox: a key that starts
// with "chromium:" or "firefox:" is kept, without that prefix, only for that
// browser, as the bundler does in npm run build.
//
// Then load the folder from chrome://extensions with "Load unpacked".
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const ENTRIES = ["_locales", "src", "pages", "public"];
const PREFIXES = {
  chrome: ["chromium", "chrome"],
  firefox: ["firefox", "gecko"]
};

// Keeps each browser-prefixed key for its own browser and drops the rest.
function manifestFor(browser, node) {
  if (Array.isArray(node)) {
    return node.map((item) => manifestFor(browser, item));
  }
  if (!node || typeof node !== "object") {
    return node;
  }
  const own = PREFIXES[browser] || [];
  const result = {};
  const prefixed = {};
  for (const [key, value] of Object.entries(node)) {
    const colon = key.indexOf(":");
    if (colon === -1) {
      result[key] = manifestFor(browser, value);
    } else if (own.includes(key.slice(0, colon))) {
      prefixed[key.slice(colon + 1)] = manifestFor(browser, value);
    }
  }
  return Object.assign(result, prefixed);
}

function stage(target = path.join(root, "dist", "unpacked"), browser = "chrome") {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const entry of ENTRIES) {
    fs.cpSync(path.join(root, entry), path.join(target, entry), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  fs.writeFileSync(path.join(target, "manifest.json"), `${JSON.stringify(manifestFor(browser, manifest), null, 2)}\n`);
  for (const entry of fs.readdirSync(path.join(root, "public"))) {
    fs.cpSync(path.join(root, "public", entry), path.join(target, entry), { recursive: true });
  }
  return target;
}

if (require.main === module) {
  const [target, browser] = process.argv.slice(2);
  console.log(`Staged the extension in ${stage(target ? path.resolve(target) : undefined, browser)}`);
}

module.exports = { stage, manifestFor };
