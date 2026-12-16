// Extract sentences + sections from PDFs exactly as the Smart Skim plugin does (pdf.js -> core.js analyze).
// Usage: node extract.mjs <core.js> <pdfjs.mjs> <out.jsonl> <pdf1> [pdf2 ...]
import fs from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const [coreFile, pdfjsFile, outFile, ...pdfs] = process.argv.slice(2);
const Core = require(coreFile);
const pdfjs = await import(pdfjsFile);
const out = fs.createWriteStream(outFile, { flags: "a" });
for (const file of pdfs) {
  const id = file.split("/").pop().replace(/\.pdf$/, "");
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
    const pages = [];
    for (let i = 0; i < Math.min(doc.numPages, 40); i++) {
      const p = await doc.getPage(i + 1);
      const tc = await p.getTextContent();
      const [x0, y0, x1, y1] = p.view;
      pages.push({ pageIndex: i, pageLabel: String(i + 1), width: x1 - x0, height: y1 - y0,
        items: tc.items.filter((it) => "str" in it && Math.abs(it.transform[1]) < 0.01 && Math.abs(it.transform[2]) < 0.01)
          .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.hypot(it.transform[2], it.transform[3]), hasEOL: !!it.hasEOL })) });
    }
    const a = Core.analyze(pages);
    out.write(JSON.stringify({ id, ok: true, numPages: doc.numPages, selfNames: a.selfNames, headings: a.headings,
      sentences: a.sentences.map((s, k) => ({ k, text: s.text, section: s.section, skip: s.skip || null })) }) + "\n");
  } catch (e) {
    out.write(JSON.stringify({ id, ok: false, error: String(e).slice(0, 200) }) + "\n");
  }
}
out.end();
