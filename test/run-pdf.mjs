// Runs the Smart Skim core on a real PDF using pdf.js, the same text API Zotero's reader uses.
// Usage: node test/run-pdf.mjs paper.pdf [density]
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const Core = require("../content/core.js");
const pdfjs = await import(process.env.PDFJS || "pdfjs-dist/legacy/build/pdf.mjs");

const file = process.argv[2];
const fs = await import("fs");
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)) }).promise;
const labels = await doc.getPageLabels();
const pages = [];
for (let i = 0; i < doc.numPages; i++) {
  const page = await doc.getPage(i + 1);
  const tc = await page.getTextContent();
  const [x0, y0, x1, y1] = page.view;
  pages.push({
    pageIndex: i, pageLabel: labels?.[i] || String(i + 1), width: x1 - x0, height: y1 - y0,
    items: tc.items.filter((it) => "str" in it && Math.abs(it.transform[1]) < 0.01)
      .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.hypot(it.transform[2], it.transform[3]), hasEOL: it.hasEOL })),
  });
}
const a = Core.analyze(pages);
console.log("Headings:", a.headings.map((h) => `${h.section}@p${h.page + 1}:"${h.text}"`).join(" | "));
const chosen = Core.select(a, pages, { density: process.argv[3] || "medium" });
const counts = {};
for (const c of chosen) {
  counts[c.facet] = (counts[c.facet] || 0) + 1;
  console.log(`[${c.facet.padEnd(10)}] p${c.pageLabel} ${c.section.padEnd(12)} ${c.score.toFixed(1)} ${c.sortIndex} rects=${c.rects.length} :: ${c.text.slice(0, 150)}`);
}
console.log(counts, "total", chosen.length, "candidates", a.sentences.filter((s) => !s.skip).length);
