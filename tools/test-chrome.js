// End-to-end check of the extension in a real Chromium, with Playwright.
//
//   npx playwright install chromium     (once)
//   npm run test:chrome                 (HEADED=1 to watch it)
//
// It stages the extension (tools/stage-unpacked.js), loads it into a fresh
// Chromium profile, serves a few local pages and checks what a reader sees:
// words annotated, a definition on click, the shared lexicon kept in
// IndexedDB, a second tab that doesn't reload the dictionaries, new text
// annotated as it appears, pages without Tibetan left alone, and the
// extension's own pages opening without errors.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");
const { stage } = require("./stage-unpacked");

function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    // Fall back to a global install (npm install -g playwright).
    const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
    return require(path.join(globalRoot, "playwright"));
  }
}

const WORD = ".tibetan-extension-word";
const TOOLTIP = "#tibetan-extension-tooltip";
const GREETING = "བཀྲ་ཤིས་བདེ་ལེགས།";
const FIRST = "ང་བོད་ཡིག་སློབ་སྦྱོང་བྱེད་ཀྱི་ཡོད། སངས་རྒྱས་ཀྱི་ཆོས་ལ་སྐྱབས་སུ་མཆིའོ།";

const PAGES = {
  "/tibetan.html": `<!doctype html><meta charset="utf-8"><title>Tibetan</title>
    <h1>${GREETING}</h1>
    <p id="first">${FIRST}</p>
    <p id="mixed">Mixed text: མི་མང་པོས་རྒྱལ་སྤྱིའི་ཚོགས་འདུར་ཞུགས། and English after.</p>
    <button id="add">Add text</button>
    <script>
      document.getElementById("add").addEventListener("click", () => {
        const p = document.createElement("p");
        p.id = "added";
        p.textContent = "དེ་རིང་གནམ་གཤིས་ཡག་པོ་འདུག";
        document.body.appendChild(p);
      });
    </script>`,
  "/english.html": `<!doctype html><meta charset="utf-8"><title>English</title>
    <p>No Tibetan here, just an ordinary page.</p>`
};

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function serve() {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/favicon.ico") {
      // Chrome asks every page for one; answer so it isn't logged as an error.
      response.writeHead(204);
      response.end();
      return;
    }
    const body = PAGES[pathname];
    response.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end(body || "not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function timeUntilWords(page, selector = WORD, timeout = 60000) {
  const started = Date.now();
  await page.waitForSelector(selector, { timeout });
  return Date.now() - started;
}

async function jsHeapMb(page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const { metrics } = await session.send("Performance.getMetrics");
  await session.detach();
  const used = metrics.find((metric) => metric.name === "JSHeapUsedSize");
  return used ? used.value / 1024 / 1024 : NaN;
}

async function main() {
  const { chromium } = loadPlaywright();
  const extensionDir = stage(path.join(os.tmpdir(), "teahouse-unpacked"));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "teahouse-profile-"));
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;

  const context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless: !process.env.HEADED,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`]
  });

  const consoleErrors = [];
  context.on("page", (page) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        const where = message.location()?.url;
        consoleErrors.push(`${page.url()}: ${message.text()}${where && where !== page.url() ? ` (${where})` : ""}`);
      }
    });
    page.on("pageerror", (error) => consoleErrors.push(`${page.url()}: ${error.message}`));
  });

  try {
    let [worker] = context.serviceWorkers();
    worker = worker || (await context.waitForEvent("serviceworker", { timeout: 30000 }));
    const extensionId = new URL(worker.url()).host;
    check("Service worker starts", Boolean(extensionId), worker.url());

    // The welcome page opens on install; close it so it doesn't skew timings.
    for (const page of context.pages()) {
      if (page.url().includes("welcome.html")) {
        await page.close();
      }
    }

    // First Tibetan page: may wait for the one-time lexicon build.
    const first = await context.newPage();
    await first.goto(`${base}/tibetan.html`);
    const firstMs = await timeUntilWords(first);
    const wordCount = await first.locator(WORD).count();
    check("Tibetan words are annotated on the first page", wordCount >= 10, `${wordCount} words, ${firstMs} ms`);
    check("English in a mixed paragraph is left as it was", (await first.locator("#mixed").innerText()).includes("and English after."));
    const pageText = await first.evaluate(() => ({
      heading: document.querySelector("h1").textContent,
      first: document.getElementById("first").textContent,
      copied: (() => {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById("first"));
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const text = selection.toString();
        selection.removeAllRanges();
        return text;
      })()
    }));
    check(
      "Annotated text keeps the page's exact characters",
      pageText.heading === GREETING && pageText.first === FIRST && pageText.copied === FIRST,
      pageText.copied === FIRST ? "" : `copied ${JSON.stringify(pageText.copied)}`
    );

    // A definition opens on click (the default tooltip mode).
    await first.locator(WORD, { hasText: "བཀྲ་ཤིས" }).first().click();
    await first.waitForSelector(`${TOOLTIP}.is-visible`, { timeout: 10000 }).catch(() => {});
    const tooltipText = (await first.locator(TOOLTIP).innerText().catch(() => "")) || "";
    check("Clicking བཀྲ་ཤིས shows its definition", /fortune|luck|auspicious/i.test(tooltipText), tooltipText.slice(0, 80).replace(/\s+/g, " "));

    // Particles get a note in plain words.
    await first.keyboard.press("Escape");
    await first.mouse.click(5, 5);
    const particle = first.locator(`#first ${WORD}`).filter({ hasText: /^ལ་?$/u }).first();
    let grammarText = "";
    if (await particle.count()) {
      await particle.click();
      await first.waitForSelector(`${TOOLTIP}.is-visible .tibetan-extension-tooltip-grammar`, { timeout: 10000 }).catch(() => {});
      grammarText = (await first.locator(`${TOOLTIP} .tibetan-extension-tooltip-grammar`).innerText().catch(() => "")) || "";
    }
    check("The particle ལ gets a grammar note", /to, at, in/.test(grammarText), grammarText.slice(0, 80));

    // Close the definition, which can sit over the page's button.
    await first.keyboard.press("Escape");
    await first.mouse.click(5, 5);

    // New text added by the page gets annotated too, without redoing the rest.
    await first.locator(`#first ${WORD}`).first().evaluate((node) => { node.dataset.keep = "1"; });
    await first.locator("#add").dispatchEvent("click");
    const addedMs = await timeUntilWords(first, `#added ${WORD}`, 10000).catch(() => -1);
    check("Text added later is annotated", addedMs >= 0, addedMs >= 0 ? `${addedMs} ms` : "never annotated");
    check(
      "Adding text leaves earlier annotations in place",
      (await first.locator(`#first ${WORD}[data-keep="1"]`).count()) === 1
    );

    // The lexicon is kept once, in the extension's IndexedDB.
    await first.waitForTimeout(1000);
    const stored = await worker.evaluate(async () => {
      const databases = await indexedDB.databases();
      return databases.map((database) => database.name);
    });
    check("The lexicon is stored in IndexedDB", stored.includes("teahouse-lexicon"), stored.join(", "));

    // Later tabs read the stored lexicon instead of rebuilding it.
    const second = await context.newPage();
    await second.goto(`${base}/tibetan.html`);
    const secondMs = await timeUntilWords(second);
    check("A second tab is annotated quickly", secondMs < 2000, `${secondMs} ms`);
    const heap = await jsHeapMb(second);
    check("A Tibetan tab stays light (under 60 MB of page memory)", heap < 60, `${heap.toFixed(1)} MB`);

    // Pages without Tibetan get nothing added.
    const english = await context.newPage();
    await english.goto(`${base}/english.html`);
    await english.waitForTimeout(1500);
    check("Pages without Tibetan are left alone", (await english.locator(WORD).count()) === 0);

    // The extension's own pages open without errors.
    for (const pagePath of ["src/popup/index.html", "src/options/index.html", "pages/dictionary.html", "pages/words.html", "pages/welcome.html", "pages/reader.html", "pages/about.html"]) {
      const before = consoleErrors.length;
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/${pagePath}`);
      await page.waitForTimeout(1500);
      check(`${pagePath} opens without errors`, consoleErrors.length === before, consoleErrors.slice(before).join(" | ").slice(0, 200));
      await page.close();
    }

    // Options lists every language, and the About page credits each one.
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/src/options/index.html`);
    await options.waitForTimeout(1000);
    // Only the languages added get a row; the others wait in "Add a language".
    const languageRows = await options.locator("#languageList .language-item").count();
    check("Options lists the one language added (Tibetan)", languageRows === 1, `${languageRows} rows`);
    const languageName = await options.locator("#languageList .language-item strong").first().textContent();
    check("Options names Tibetan, not its code", /^Tibetan/.test(languageName || ""), languageName);
    const addable = await options.locator("#addLanguage option").count();
    check("Options offers Chinese and Japanese to add", addable === 2, `${addable} options`);
    const settingsFor = await options.locator("#settingsLanguage").inputValue();
    const tibetanShown = await options.locator('[data-language-settings="bo"]').isVisible();
    check("Options shows Tibetan's own settings", settingsFor === "bo" && tibetanShown, settingsFor);
    await options.locator('.pos-choice[data-pos="ADP"]').click();
    const posText = await options.locator("#posDescription").textContent();
    check("Clicking a part of speech explains it", /relate/.test(posText || ""), posText);
    const navLinks = await options.locator(".teahouse-page-nav a").count();
    check("Options has the page menu", navLinks === 5, `${navLinks} links`);

    // The color example follows the theme and the underline switch.
    const firstWord = options.locator("#colorPreviewText .tibetan-extension-word").first();
    const shade = () => firstWord.evaluate((el) => getComputedStyle(el).backgroundColor);
    const vividShade = await shade();
    await options.selectOption("#posColorTheme", "ocean");
    const oceanShade = await shade();
    await options.check("#posColorUnderline");
    const underline = await firstWord.evaluate((el) => getComputedStyle(el).borderBottomWidth);
    check("The color example changes with the theme", vividShade !== oceanShade, `${vividShade} then ${oceanShade}`);
    check("The underline switch underlines the example", underline === "3px", underline);
    await options.uncheck("#posColorUnderline");
    await options.selectOption("#posColorTheme", "vivid");
    await options.goto(`chrome-extension://${extensionId}/pages/about.html`);
    await options.waitForTimeout(1000);
    // Only the languages added (Tibetan by default) are credited.
    const credits = await options.locator("#aboutLanguages section").count();
    const aboutHeading = await options.locator("#aboutLanguages h3").first().textContent();
    check("The About page credits only the languages added", credits === 1 && /^Tibetan/.test(aboutHeading || ""), `${credits} sections, ${aboutHeading}`);
    await options.close();

    // The reader annotates pasted text.
    const reader = await context.newPage();
    await reader.goto(`chrome-extension://${extensionId}/pages/reader.html`);
    await reader.locator("#readerText").fill(FIRST);
    await reader.locator("#readerShow").click();
    const readerMs = await timeUntilWords(reader, `#readerOutput ${WORD}`, 10000).catch(() => -1);
    check("The reader annotates pasted text", readerMs >= 0, readerMs >= 0 ? `${readerMs} ms` : "never annotated");
    await reader.close();

    const pageErrors = consoleErrors.filter((line) => line.startsWith(base));
    check("No errors on the test pages", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 200));
  } finally {
    await context.close();
    server.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }

  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
