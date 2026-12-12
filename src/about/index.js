(() => {
  const extension = globalThis.TibetanExtension || (globalThis.TibetanExtension = {});

  // Credits for every dictionary Teahouse uses. JMdict's licence asks for
  // its acknowledgement on a separate screen such as this one; CC-CEDICT's
  // CC BY-SA licence asks for attribution and a link to the licence.
  // License notices shipped with the extension (public/licenses, served at licenses/).
  const NOTICE_FILES = { "CC-CEDICT": "licenses/CC-CEDICT.txt", JMdict: "licenses/JMdict.txt" };

  function link(text, href) {
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    anchor.textContent = text;
    return anchor;
  }

  function languageName(id, fallback) {
    try {
      return new Intl.DisplayNames([chrome.i18n.getUILanguage() || "en"], { type: "language" }).of(id) || fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function sourceItem(source) {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = source.name;
    item.append(name, document.createTextNode(` — ${source.by} — `));
    item.appendChild(link(source.license, source.licenseUrl));
    if (source.url) {
      item.append(document.createTextNode(" · "), link(extension.i18n.getMessage("aboutProjectPage"), source.url));
    }
    if (NOTICE_FILES[source.name]) {
      item.append(
        document.createTextNode(" · "),
        link(extension.i18n.getMessage("aboutLicenseNotice"), chrome.runtime.getURL(NOTICE_FILES[source.name]))
      );
    }
    if (source.statement) {
      const statement = document.createElement("p");
      statement.className = "about-note";
      statement.lang = "en";
      statement.textContent = source.statement;
      item.appendChild(statement);
    }
    return item;
  }

  function render() {
    const sections = extension.packCatalog.ids().map((id) => {
      const pack = extension.packCatalog.get(id);
      const section = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = `${languageName(id, pack.name)} · ${pack.nativeName}`;
      const note = document.createElement("p");
      note.className = "about-note";
      note.textContent = extension.i18n.getMessage(pack.source === "bundled" ? "aboutIncluded" : "aboutDownloaded");
      const list = document.createElement("ul");
      pack.dictionaries.forEach((source) => list.appendChild(sourceItem(source)));
      section.append(heading, note, list);
      if (pack.voice) {
        const voiceNote = document.createElement("p");
        voiceNote.className = "about-note";
        voiceNote.textContent = extension.i18n.getMessage("aboutVoice");
        const voiceList = document.createElement("ul");
        voiceList.appendChild(sourceItem(pack.voice.credit));
        section.append(voiceNote, voiceList);
      }
      return section;
    });
    document.getElementById("aboutLanguages").replaceChildren(...sections);
  }

  document.addEventListener("DOMContentLoaded", () => {
    extension.i18n.localizePage();
    document.getElementById("aboutVersion").textContent = chrome.runtime.getManifest().version;
    render();
  }, { once: true });
})();
