// End-to-end test of smartskim.js with a mocked Zotero and a real pdf.js document.
import fs from "fs";
import vm from "vm";
const pdfjs = await import(process.env.PDFJS);
const root = new URL("..", import.meta.url).pathname;
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(process.argv[2])) }).promise;

const saved = [], erased = [], notes = [];
let lastProgress = "";
class Item {
  constructor(type) { this.type = type; this.tags = []; this.id = Math.random(); }
  addTag(t) { this.tags.push(t); }
  hasTag(t) { return this.tags.includes(t); }
  setNote(h) { this.note = h; }
  async save() { saved.push(this); }
  async saveTx() { (this.type === "note" ? notes : saved).push(this); }
  async eraseTx() { erased.push(this); }
}
const att = { getFilePathAsync: async () => "/x.pdf", id: 1, key: "ABCD1234", libraryID: 1, isPDFAttachment: () => true, getAnnotations: () => saved.filter((s) => s.parentID === 1), getField: () => "" };
const parent = { id: 2, libraryID: 1, getField: () => "Test paper", getNotes: () => [], isRegularItem: () => true };
att.parentItem = parent;
const reader = { itemID: 1, _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument: doc } } } } };
const prefs = { "extensions.smartskim.density": "medium" };
if (process.env.PROVIDER) { prefs["extensions.smartskim.llm.provider"] = process.env.PROVIDER; prefs["extensions.smartskim.llm.model"] = "qwen3.5:4b"; }
class PW {
  constructor() { const self = this; this.ItemProgress = class { constructor(i, t) { lastProgress = t; } setProgress() {} setText(t) { lastProgress = t; } setError() { lastProgress = "ERROR " + lastProgress; } }; }
  changeHeadline() {} show() {} startCloseTimer() {} addDescription(d) { lastProgress = d; }
}
const Zotero = {
  debug: () => {}, logError: (e) => console.error("logError", e),
  Prefs: { get: (k) => prefs[k] },
  ProgressWindow: PW, Item,
  Items: { get: (id) => (id === 1 ? att : null), erase: async (ids) => erased.push(...ids) },
  DB: { executeTransaction: async (fn) => fn() },
  Utilities: { htmlSpecialChars: (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;") },
  Promise: { delay: (ms) => new Promise((r) => setTimeout(r, ms)) },
  Reader: { _readers: [], open: async () => { setTimeout(() => Zotero.Reader._readers.push(reader), 300); return undefined; }, getByTabID: () => null },
  getMainWindow: () => ({}),
  HTTP: { request: async (m, url, o) => {
    const body = JSON.parse(o.body);
    const lines = [...body.messages[1].content.matchAll(/^(\d+) \[(\w+)\] (.*)$/gm)];
    const labels = lines.filter((x) => /given|we propose|we introduce|achieves|limitation|defines/i.test(x[3]))
      .map((x) => ({ i: +x[1], f: /given|defines/i.test(x[3]) ? "method" : /achieves/i.test(x[3]) ? "result" : /limitation/i.test(x[3]) ? "limitation" : "goal", imp: 3 }));
    return { status: 200, response: { message: { content: JSON.stringify({ labels }) } } };
  } },
};
const ctx = vm.createContext({ Zotero, console, JSON, Math, Map, Set, Date, Promise, String, Object, Array, Number, Error });
for (const f of ["core.js", "llm.js", "smartskim.js"]) vm.runInContext(fs.readFileSync(root + "content/" + f, "utf8"), ctx, { filename: f });
const SS = vm.runInContext("SmartSkim", ctx);
await SS.skim(att, {});
console.log("progress:", lastProgress);
console.log("annotations:", saved.length, "notes:", notes.length);
const a = saved[0];
console.log("sample annotation:", JSON.stringify({ type: a.annotationType, color: a.annotationColor, comment: a.annotationComment, page: a.annotationPageLabel, sort: a.annotationSortIndex, pos: JSON.parse(a.annotationPosition), tags: a.tags, text: a.annotationText.slice(0, 80) }));
fs.writeFileSync("/tmp/note.html", notes[0].note);
// Re-run should clear the old highlights first
await SS.skim(att, {}, reader);
console.log("after re-run: erased", erased.length, "saved total", saved.length);
// Dump highlights for visual check
fs.writeFileSync("/tmp/anns.json", JSON.stringify(saved.slice(0, notesCount()).map((s) => ({ page: JSON.parse(s.annotationPosition).pageIndex, rects: JSON.parse(s.annotationPosition).rects, color: s.annotationColor }))));
function notesCount() { return saved.length / 2; }
