// The same menu at the top of every extension page, so each page leads to
// the others. Pages open with chrome.runtime.getURL, which works in both the
// source and the built layout; Options opens with openOptionsPage.
(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  const ITEMS = [
    { key: "dictionaryHeading", fallback: "Look up a word", page: "pages/dictionary.html" },
    { key: "readerTitle", fallback: "Paste text to translate", page: "pages/reader.html" },
    { key: "myWordsButton", fallback: "Saved words", page: "pages/words.html" },
    { key: "options", fallback: "Options", options: true },
    { key: "navAbout", fallback: "About", page: "pages/about.html" }
  ];

  function isCurrent(item) {
    const path = location.pathname;
    return item.options ? /\/options\/index\.html$/.test(path) : path.endsWith(`/${item.page}`);
  }

  function render() {
    const main = document.querySelector("main");
    if (!main || main.querySelector(".teahouse-page-nav")) return;
    const nav = document.createElement("nav");
    nav.className = "teahouse-page-nav";
    nav.setAttribute("aria-label", extension.i18n.getMessage("navMenuLabel", "Teahouse Languages pages"));
    const list = document.createElement("ul");
    for (const item of ITEMS) {
      const link = document.createElement("a");
      link.textContent = extension.i18n.getMessage(item.key, item.fallback);
      link.href = item.options ? "#" : chrome.runtime.getURL(item.page);
      if (isCurrent(item)) link.setAttribute("aria-current", "page");
      if (item.options) {
        link.addEventListener("click", (event) => {
          event.preventDefault();
          chrome.runtime.openOptionsPage();
        });
      }
      const entry = document.createElement("li");
      entry.appendChild(link);
      list.appendChild(entry);
    }
    nav.appendChild(list);
    main.prepend(nav);
  }

  extension.pageNav = { render };
  render();
})();
