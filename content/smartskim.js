/* Smart Skim — Zotero integration (desktop only).
 * Creates ordinary Zotero highlight annotations, so they sync to Zotero for iPad / iPhone. */
var SmartSkim = {
  id: null, version: null, rootURI: null,
  PREF: "extensions.smartskim.",
  TAG: "smart-skim",
  addedIDs: new Map(), // window -> [element ids]

  init({ id, version, rootURI }) {
    this.id = id; this.version = version; this.rootURI = rootURI;
  },

  log(msg) { Zotero.debug("[Smart Skim] " + msg); },
  pref(name) { return Zotero.Prefs.get(this.PREF + name, true); },

  // ---------------- UI ----------------
  addToAllWindows() {
    for (const win of Zotero.getMainWindows()) if (win.ZoteroPane) this.addToWindow(win);
  },
  removeFromAllWindows() {
    for (const win of Zotero.getMainWindows()) this.removeFromWindow(win);
  },

  addToWindow(win) {
    const doc = win.document;
    const ids = [];
    const mk = (tag, attrs) => {
      const el = doc.createXULElement(tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      if (attrs.id) ids.push(attrs.id);
      return el;
    };

    // Item context menu
    const itemMenu = doc.getElementById("zotero-itemmenu");
    if (itemMenu) {
      itemMenu.appendChild(mk("menuseparator", { id: "smartskim-sep" }));
      const menu = mk("menu", { id: "smartskim-menu", label: "Smart Skim" });
      const popup = mk("menupopup", { id: "smartskim-popup" });
      const run = mk("menuitem", { id: "smartskim-run", label: "Skim paper (add highlights)" });
      run.addEventListener("command", () => this.runOnSelection(win));
      const clear = mk("menuitem", { id: "smartskim-clear", label: "Remove skim highlights" });
      clear.addEventListener("command", () => this.clearOnSelection(win));
      popup.append(run, clear);
      menu.appendChild(popup);
      itemMenu.appendChild(menu);
    }

    // Tools menu: works on the open reader tab (or the selection)
    const tools = doc.getElementById("menu_ToolsPopup");
    if (tools) {
      const t = mk("menuitem", { id: "smartskim-tools", label: "Smart Skim: skim current paper", key: "smartskim-key" });
      t.addEventListener("command", () => this.runOnCurrent(win));
      tools.appendChild(t);
    }

    // Shortcut: Ctrl/Cmd + Shift + K
    const keyset = doc.getElementById("mainKeyset") || doc.querySelector("keyset");
    if (keyset) {
      const key = mk("key", { id: "smartskim-key", key: "K", modifiers: "accel,shift" });
      key.addEventListener("command", () => this.runOnCurrent(win));
      keyset.appendChild(key);
    }
    this.addedIDs.set(win, ids);
  },

  removeFromWindow(win) {
    const ids = this.addedIDs.get(win) || ["smartskim-sep", "smartskim-menu", "smartskim-tools", "smartskim-key"];
    for (const id of ids) win.document.getElementById(id)?.remove();
    this.addedIDs.delete(win);
  },

  // ---------------- Commands ----------------
  async pdfAttachmentsFromSelection(win) {
    const out = [];
    for (const item of win.ZoteroPane.getSelectedItems()) {
      if (item.isPDFAttachment && item.isPDFAttachment()) out.push(item);
      else if (item.isRegularItem()) {
        const att = await item.getBestAttachment();
        if (att && att.isPDFAttachment()) out.push(att);
      }
    }
    return out;
  },

  currentReader(win) {
    const tabID = win.Zotero_Tabs?.selectedID;
    return tabID ? Zotero.Reader.getByTabID(tabID) : null;
  },

  async runOnCurrent(win) {
    const reader = this.currentReader(win);
    if (reader) {
      const att = Zotero.Items.get(reader.itemID);
      if (att?.isPDFAttachment()) return this.skim(att, win, reader);
    }
    return this.runOnSelection(win);
  },

  async runOnSelection(win) {
    const atts = await this.pdfAttachmentsFromSelection(win);
    if (!atts.length) return this.toast("Select an item that has a PDF.", true);
    for (const att of atts) await this.skim(att, win);
  },

  async clearOnSelection(win) {
    const atts = await this.pdfAttachmentsFromSelection(win);
    let n = 0;
    for (const att of atts) n += await this.clear(att);
    this.toast(`Removed ${n} skim highlight${n === 1 ? "" : "s"}.`);
  },

  // ---------------- Core flow ----------------
  async skim(att, win, reader) {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline("Smart Skim");
    const parent = att.parentItem;
    const title = parent ? parent.getField("title") : att.getField("title");
    const line = new pw.ItemProgress("chrome://zotero/skin/16/universal/pdf.svg", "Reading " + (title || "PDF") + "…");
    pw.show();
    try {
      const pages = await this.extractPages(att, reader);
      line.setProgress(35);
      const analysis = SmartSkimCore.analyze(pages);
      const facets = SmartSkimCore.FACET_KEYS.filter((f) => this.pref("facet." + f) !== false);
      let labels = null, llmError = null;
      const provider = this.pref("llm.provider") || "none";
      if (provider !== "none") {
        line.setText(`Classifying sentences with ${provider === "ollama" ? (this.pref("llm.model") || "qwen3.5:4b") + " on Ollama (can take a few minutes)" : provider}…`);
        try {
          labels = await SmartSkimLLM.classify({
            provider,
            apiKey: this.pref("llm.apiKey"),
            model: this.pref("llm.model"),
            endpoint: this.pref("llm.endpoint"),
          }, title, SmartSkimCore.llmCandidates(analysis), (p) => line.setProgress(35 + 40 * p));
        } catch (e) {
          this.log("LLM failed, falling back to heuristics: " + e);
          labels = null;
          llmError = e.message || String(e);
          line.setText("AI classification failed, using built-in rules…");
        }
      }
      line.setProgress(75);
      const chosen = SmartSkimCore.select(analysis, pages, { density: this.pref("density") || "medium", facets, labels });
      await this.clear(att);
      await this.writeAnnotations(att, chosen);
      if (this.pref("createNote") !== false && parent) await this.writeNote(parent, att, chosen);
      line.setProgress(100);
      const counts = {};
      for (const c of chosen) counts[c.facet] = (counts[c.facet] || 0) + 1;
      line.setText(`${chosen.length} highlights · ` +
        Object.entries(counts).map(([f, n]) => `${SmartSkimCore.FACETS[f].label} ${n}`).join(", ") +
        (labels ? " (AI)" : "") + (llmError ? `. AI failed, used built-in rules: ${llmError}` : ""));
      pw.startCloseTimer(6000);
    } catch (e) {
      Zotero.logError(e);
      line.setError();
      line.setText("Smart Skim failed: " + (e.message || e));
      pw.startCloseTimer(10000);
    }
  },

  // Open (or reuse) the Zotero reader and read text with positions through its pdf.js instance.
  async extractPages(att, reader) {
    const path = await att.getFilePathAsync();
    if (!path) throw new Error("The PDF file isn't on this computer yet. Open it once in Zotero so it downloads, then try again.");

    const findLoaded = () => (Zotero.Reader._readers || []).find((r) => r.itemID === att.id && !r._isTabClosed);
    if (!reader) reader = findLoaded();
    if (!reader) {
      // Reader.open() returns undefined when it only selects an existing, unloaded tab
      // (e.g. a tab restored after restart). That tab then loads, so wait for it.
      reader = await Zotero.Reader.open(att.id, null, { allowDuplicate: false });
      for (let t = 0; !reader && t < 200; t++) { // up to ~20 s
        await Zotero.Promise.delay(100);
        reader = findLoaded();
      }
    }
    if (!reader) throw new Error("Could not open the PDF in Zotero's reader");
    if (reader._initPromise) await reader._initPromise;
    try { await reader._internalReader?._primaryView?.initializedPromise; } catch (_) {}

    const app = await this.waitForPdfApp(reader);
    // Objects returned from the reader's content window arrive behind Xray wrappers that hide
    // pdf.js methods; waive them so we can call getPage / getTextContent.
    const waive = (o) => {
      if (!o || typeof o !== "object") return o;
      try { if (typeof Components !== "undefined" && Components.utils?.waiveXrays) return Components.utils.waiveXrays(o); } catch (_) {}
      return o.wrappedJSObject || o;
    };
    const pdf = waive(app.pdfDocument);
    const viewerPages = waive(waive(app.pdfViewer)?._pages);
    let labels = null;
    try { labels = waive(await pdf.getPageLabels()); } catch (_) {}
    const pages = [];
    const numPages = pdf.numPages;
    for (let i = 0; i < numPages; i++) {
      let page = null;
      try { page = waive(await pdf.getPage(i + 1)); } catch (e) { this.log("getPage failed: " + e); }
      if (!page || typeof page.getTextContent !== "function") {
        // Fallback: the page object pdf.js's viewer already holds
        page = waive(viewerPages?.[i]?.pdfPage);
      }
      if (!page || typeof page.getTextContent !== "function") {
        throw new Error(`Can't read text of page ${i + 1} (pdf.js API not reachable)`);
      }
      const tc = waive(await page.getTextContent());
      // Copy out of the content compartment as plain data.
      const items = JSON.parse(JSON.stringify(tc.items));
      const view = JSON.parse(JSON.stringify(page.view));
      pages.push({
        pageIndex: i,
        pageLabel: (labels && labels[i]) || String(i + 1),
        width: view[2] - view[0],
        height: view[3] - view[1],
        items: items
          .filter((it) => typeof it.str === "string" && Math.abs(it.transform[1]) < 0.01 && Math.abs(it.transform[2]) < 0.01)
          .map((it) => ({
            str: it.str, x: it.transform[4], y: it.transform[5], w: it.width,
            h: it.height || Math.hypot(it.transform[2], it.transform[3]), hasEOL: !!it.hasEOL,
          })),
      });
    }
    return pages;
  },

  async waitForPdfApp(reader) {
    const getters = [
      () => reader._internalReader?._primaryView?._iframeWindow,
      () => reader._iframeWindow?.wrappedJSObject?._reader?._primaryView?._iframeWindow,
      () => reader._iframeWindow?.document?.querySelector("iframe")?.contentWindow,
    ];
    for (let t = 0; t < 300; t++) { // up to ~30 s
      for (const g of getters) {
        let w = null;
        try { w = g(); } catch (_) {}
        const app = w && (w.wrappedJSObject?.PDFViewerApplication || w.PDFViewerApplication);
        if (app && app.pdfDocument) return app;
      }
      await Zotero.Promise.delay(100);
    }
    throw new Error("Timed out waiting for the PDF to load");
  },

  async writeAnnotations(att, chosen) {
    await Zotero.DB.executeTransaction(async () => {
      for (const c of chosen) {
        const f = SmartSkimCore.FACETS[c.facet];
        const item = new Zotero.Item("annotation");
        item.libraryID = att.libraryID;
        item.parentID = att.id;
        item.annotationType = "highlight";
        item.annotationText = c.text;
        item.annotationComment = this.pref("commentLabels") === false ? "" : f.label;
        item.annotationColor = this.pref("color." + c.facet) || f.color;
        item.annotationPageLabel = c.pageLabel;
        item.annotationSortIndex = c.sortIndex;
        item.annotationPosition = JSON.stringify({ pageIndex: c.pageIndex, rects: c.rects });
        item.addTag(this.TAG);
        item.addTag("skim:" + c.facet);
        await item.save();
      }
    });
  },

  async writeNote(parent, att, chosen) {
    const esc = (s) => Zotero.Utilities.htmlSpecialChars(s);
    let html = `<div data-schema-version="9"><h1>Smart Skim — ${esc(parent.getField("title") || "")}</h1>`;
    html += `<p><em>Generated ${new Date().toLocaleDateString()} · tap a page number to jump in the PDF.</em></p>`;
    for (const f of SmartSkimCore.FACET_KEYS) {
      const rows = chosen.filter((c) => c.facet === f);
      if (!rows.length) continue;
      const meta = SmartSkimCore.FACETS[f];
      html += `<h2>${meta.emoji} ${meta.label}</h2><ul>`;
      for (const c of rows) {
        const link = `zotero://open-pdf/library/items/${att.key}?page=${c.pageIndex + 1}`;
        html += `<li>${esc(c.text)} <a href="${link}">(p. ${esc(c.pageLabel)})</a></li>`;
      }
      html += "</ul>";
    }
    html += "</div>";
    // Replace an earlier skim note
    for (const id of parent.getNotes()) {
      const n = Zotero.Items.get(id);
      if (n.hasTag(this.TAG)) await n.eraseTx();
    }
    const note = new Zotero.Item("note");
    note.libraryID = parent.libraryID;
    note.parentID = parent.id;
    note.setNote(html);
    note.addTag(this.TAG);
    await note.saveTx();
  },

  async clear(att) {
    const anns = att.getAnnotations().filter((a) => a.hasTag(this.TAG));
    if (anns.length) await Zotero.Items.erase(anns.map((a) => a.id));
    return anns.length;
  },

  toast(msg, isError) {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline("Smart Skim");
    pw.addDescription(msg);
    pw.show();
    pw.startCloseTimer(isError ? 6000 : 3500);
  },
};
