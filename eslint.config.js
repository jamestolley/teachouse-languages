const js = require("@eslint/js");
const globals = require("globals");

module.exports = [
  {
    // Vendored third-party bundles and generated output.
    ignores: ["dist/**", "node_modules/**", "src/shared/jsewts.js", "src/shared/ewts-converter.js", "src/shared/ts-fsrs.js"]
  },
  js.configs.recommended,
  {
    // Extension scripts load as classic scripts and share globalThis.TibetanExtension.
    files: ["src/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        TibetanConverter: "readonly"
      }
    },
    rules: {
      // Content scripts run on every site; keep its console clean.
      "no-console": ["error", { allow: ["warn", "error"] }]
    }
  },
  {
    // The background service worker is an ES module (manifest "type": "module"),
    // and so is the voice code it imports.
    files: ["src/background/service-worker.js", "src/background/voice-store.js"],
    languageOptions: { sourceType: "module" }
  },
  {
    files: ["tools/**/*.js", "eslint.config.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: globals.node
    }
  },
  {
    files: ["tools/**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node }
  },
  {
    // Callbacks passed to page.evaluate() run inside the browser page.
    files: ["tools/test-chrome.js"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  },
  {
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }]
    }
  }
];
