# Smart Skim for ML Papers (Zotero plugin)

Semantic Scholar–style skimming highlights for machine-learning papers, written as **real Zotero highlight annotations**. The plugin runs on your Mac, and Zotero Sync carries the highlights to Zotero on your iPad and iPhone.

| Facet | Colour | What it marks |
|---|---|---|
| 🎯 Goal | purple | The problem or question the paper addresses |
| ✨ Novelty | orange | What is new compared with prior work, the main contribution |
| 🛠 Method | blue | The core idea of how the approach works |
| 📈 Result | green | Concrete findings and numbers |
| ⚠️ Limitation | red | Weaknesses and open problems the authors admit |

Yellow is never used, so your own yellow highlights stay separate from Smart Skim's.

## How the platforms fit together

```
 Mac (Zotero 7 / 8 + this plugin)          iPad / iPhone (Zotero app)
 ─────────────────────────────────         ──────────────────────────
 Right-click paper → Smart Skim  ──sync──▶  Same coloured highlights
 creates highlights + summary note          Filter by colour or tag
                                            Read the summary note
```

Zotero's iOS app can't run plugins. Smart Skim's output is ordinary Zotero data (annotations, tags and a note), so the iPad and iPhone apps show it like any other highlight.

## Install (macOS)

1. Download `smart-skim.xpi` from the [latest release](https://github.com/AiMl-hub/smart-skim-zotero-plugin/releases/latest).
2. In Zotero, open **Tools → Plugins**, click the ⚙︎ gear, choose **Install Plugin From File…**, and select the `.xpi`.
3. Make sure sync is on (**Zotero → Settings → Sync**) and that file syncing is enabled, so your iPad and iPhone also get the PDFs.

## Use

- **From the library:** right-click one or more papers, then choose **Smart Skim → Skim paper (add highlights)**.
- **While reading:** press **⌘⇧K**, or use **Tools → Smart Skim: skim current paper**.
- **Undo:** right-click the paper, then choose **Smart Skim → Remove skim highlights**. This removes only Smart Skim's highlights. Running Skim again replaces the old set.

Each run creates:
- Coloured highlights. Each one has the facet name as its comment and the tags `smart-skim` and `skim:goal`, `skim:method`, and so on.
- A child note called **"Smart Skim — <title>"**. It groups the highlighted sentences by facet, and each sentence links to its page. This note is the quickest way to skim a paper on an iPhone.

**On iPad or iPhone:** sync, open the PDF, and open the annotations sidebar. Use its filter to show a single colour or tag. For example, pick green to read only the results.

## Settings (Zotero → Settings → Smart Skim)

- **Density:** Low, Medium (default) or High.
- **Facets:** turn individual facets on or off.
- **AI classification (optional, recommended):**
  - *None:* built-in rules using cue phrases plus section detection (Abstract, Intro, Method, Experiments, Conclusion). It runs offline and works well for most papers.
  - *Anthropic:* paste an API key and set a model, for example `claude-haiku-4-5`.
  - *Ollama (local, recommended):* choose **Ollama** and leave the API key and endpoint empty. The default model is `qwen3.5:4b` (about 3.4 GB); `qwen3.5:2b` is faster. The plugin uses Ollama's native API with a 16k context window, JSON-schema output, a cap on output length, and thinking turned off. It refuses any Ollama address that isn't on this Mac.
  - *OpenAI-compatible:* OpenAI, OpenRouter or LM Studio.
  - Only the sentence text is sent, never the PDF file. If the AI call fails, the plugin falls back to the built-in rules.

## How it works

1. Opens the PDF in Zotero's reader and reads the text and its positions through the reader's pdf.js.
2. Rebuilds the text in reading order, joins hyphenated words, and skips footnotes, captions and tables (they are set in smaller type).
3. Finds section headings. Related Work, References, Acknowledgments and the Appendix are skipped.
4. Splits the text into sentences, with ML-paper abbreviations such as *e.g.*, *et al.*, *Fig.* and *Eq.* handled.
5. Scores each sentence for each facet (built-in rules or AI), weighted by section. For example, Results counts for more inside Experiments.
6. Picks sentences under a per-facet budget and a per-page cap, so highlights are spread across the paper.
7. Saves each sentence as a highlight with exact rectangles, so it lines up with the text on every device.

## Development

```
content/core.js       pure JS: text assembly, sections, sentences, scoring, rects (unit-testable)
content/llm.js        optional LLM classification
content/smartskim.js  Zotero integration: menus, reader text extraction, annotations, note
bootstrap.js          Zotero 7/8 bootstrap entry
test/run-pdf.mjs      run the analysis on any PDF with pdf.js:  node test/run-pdf.mjs paper.pdf
test/mock-zotero.mjs  end-to-end run with a mocked Zotero
```

To test outside Zotero, run `npm i pdfjs-dist@4`, then
`PDFJS=node_modules/pdfjs-dist/legacy/build/pdf.mjs node test/run-pdf.mjs paper.pdf high`.

To rebuild the `.xpi`, run `zip -r smart-skim.xpi manifest.json bootstrap.js prefs.js icon.svg content`.

## How the built-in rules were made (v0.2.0)

The cue phrases were mined from CSAbstruct (human-labelled CS abstracts) and 150 papers accepted at NeurIPS, ICML, ICLR, ACL, EMNLP and CVPR (2024–2025). See `docs/REPORT.md` for the method and before/after evaluation, and `docs/cue_phrases.csv` for every phrase with its evidence.
