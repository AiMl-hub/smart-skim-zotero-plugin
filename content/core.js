/* Smart Skim core: pure JS, no Zotero APIs. Loaded by bootstrap.js and by Node tests.
 *
 * Input:  pages = [{ pageIndex, pageLabel, width, height, items: [{str, x, y, w, h, hasEOL}] }]
 *         (x, y = baseline origin in PDF user space, origin bottom-left; w/h in PDF units)
 * Output: sentences with section, facet, score and highlight rects in PDF coordinates.
 */
var SmartSkimCore = (function () {
  "use strict";

  const FACETS = {
    goal:       { label: "Goal",       color: "#a28ae5", emoji: "🎯" }, // purple
    novelty:    { label: "Novelty",    color: "#f19837", emoji: "✨" }, // orange
    method:     { label: "Method",     color: "#2ea8e5", emoji: "🛠" }, // blue
    result:     { label: "Result",     color: "#5fb236", emoji: "📈" }, // green
    limitation: { label: "Limitation", color: "#ff6666", emoji: "⚠️" }, // red
  };
  const FACET_KEYS = Object.keys(FACETS);

  // ---------- Section detection ----------
  const SECTION_PATTERNS = [
    ["abstract", /^abstract\b/i],
    ["introduction", /^(introduction|motivation)\b/i],
    ["related", /^(related work|related works|background|prior work|literature review|preliminar(y|ies))\b/i],
    ["method", /^(method|methods|methodology|approach|our approach|proposed method|model|framework|architecture|algorithm|problem (formulation|setup|statement)|technical approach)\b/i],
    ["experiments", /^(experiments?|experimental (setup|results|evaluation)|evaluation|results|empirical (results|evaluation|study)|ablations?( stud(y|ies))?|analysis|main results|benchmarks?)\b/i],
    ["discussion", /^discussion\b/i],
    ["statements", /^(ethics statement|ethical (statement|considerations)|broader impacts?( statement)?|impact statement|reproducibility statement|societal impacts?)\b/i],
    ["limitations", /^(limitations?|limitations and future work)\b/i],
    ["conclusion", /^(conclusions?|concluding remarks|summary|conclusion and future work|conclusions and future work)\b/i],
    ["references", /^(references|bibliography)\s*$/i],
    ["acknowledgments", /^acknowledg(e)?ments?\b/i],
    ["appendix", /^(appendix|appendices|supplementary material)\b/i],
  ];

  // Numbered top-level headings: keywords anywhere in the title, first match wins.
  const NUMBERED_KEYWORDS = [
    ["references", /^(references|bibliography)$/i],
    ["acknowledgments", /acknowledg/i],
    ["conclusion", /conclu|concluding|summary and/i],
    ["statements", /ethic|broader impact|societal impact|impact statement|reproducibility statement/i],
    ["limitations", /limitation/i],
    ["discussion", /discussion/i],
    ["introduction", /introduction|motivation/i],
    ["related", /related|background|prior work|preliminar|literature/i],
    ["experiments", /experiment|evaluation|results|empirical|benchmark|ablation|analys|case stud/i],
    ["method", /method|approach|model|framework|architecture|algorithm|formulation|problem (statement|setup|definition)|our /i],
  ];
  const TOP_ONLY = new Set(["abstract", "introduction", "related", "references", "acknowledgments", "conclusion", "limitations", "appendix", "discussion", "statements"]);
  // Returns a section name, "sub" for a numbered subsection (a sentence boundary only), or null.
  function detectHeading(lineText, selfNames) {
    let t = lineText.trim();
    if (!t || t.length > 70 || !/^[A-Z0-9IVX]/.test(t)) return null;
    const sub = /^\d+\.\d+(\.\d+)*\.?\s+[A-Z]/.test(t);
    if (sub) return t.split(/\s+/).length <= 10 && !/[.,;]$/.test(t) ? "sub" : null;
    const numbered = /^((\d+|[IVX]+|[A-H])\.?)\s+(?=[A-Z])/.exec(t);
    let body = numbered ? t.slice(numbered[0].length) : t;
    body = body.replace(/[:.]\s*$/, "").trim();
    const words = body.split(/\s+/).length;
    if (words > 8) return null;
    if (/^(we|our|this|these|it|they|in|to|for|as)\b/i.test(body)) return null; // list items, not headings
    if (numbered && !/^[A-H]\.?$/.test(numbered[1])) {
      for (const [name, re] of NUMBERED_KEYWORDS) if (re.test(body)) return name;
    }
    for (const [name, re] of SECTION_PATTERNS) {
      if (!re.test(body)) continue;
      if (numbered) {
        if (/^[A-H]\.?$/.test(numbered[1])) return "appendix-maybe";
        return name;
      }
      // Unnumbered: whole line must be the heading phrase, and only for unambiguous names.
      if (TOP_ONLY.has(name) && words <= 4 && !/[.,;]$/.test(lineText.trim())) return name;
      if (body === body.toUpperCase() && words <= 4) return name;
      return null;
    }
    if (numbered && /^\d+$/.test(numbered[1]) && words <= 6 && !/[.,;]$/.test(t)) {
      if (selfNames && selfNames.some((n) => body.includes(n))) return "method";
      return "body-heading";
    }
    if (/^[A-H]\.?\s+[A-Z][a-z]/.test(t) && words <= 8) return "appendix-maybe";
    return null;
  }

  // ---------- The paper's own names (e.g. "ChartEditBench", "LoRA", "DPO", "Transformer") ----------
  const GENERIC = new Set(["The","This","These","A","An","In","We","Our","It","LLM","LLMs","MLLM","MLLMs","LMM","LMMs","NLP","AI","ML","RL","RLHF","GPT","CNN","RNN","LSTM","API","SOTA","GPU","GPUs","CPU","URL","PDF","QA","VQA","OCR","ASR"]);
  function findSelfNames(text) {
    const head = text.slice(0, 12000);
    const names = new Map();
    const verb = /\b(?:we|this (?:paper|work))\s+(?:propose|introduce|present|release|develop|build|construct|call|name|term|dub)s?\b([^.]{0,160})/gi;
    let m;
    while ((m = verb.exec(head))) {
      const tail = m[1];
      const grab = [];
      const paren = tail.match(/\(([A-Z][\w-]{1,30})\)/); if (paren) grab.push(paren[1]);
      const called = tail.match(/\b(?:called|named|dubbed|termed|or|the)\s+([A-Z][\w-]{2,40})/); if (called) grab.push(called[1]);
      const direct = tail.match(/^\s*(?:a |an |the )?([A-Z][a-z0-9]*[A-Z][\w-]*|[A-Z]{2,}[\w-]*)/); if (direct) grab.push(direct[1]);
      for (const g of grab) if (!GENERIC.has(g)) names.set(g, (names.get(g) || 0) + 1);
    }
    // keep names the paper actually keeps using
    return [...names.keys()].filter((n) => text.split(n).length - 1 >= 3);
  }

  // ---------- Text assembly ----------
  // Build one document-wide string with a char map back to (page, item, offset).
  function assemble(pages) {
    // Body font size = most common item height, weighted by characters.
    const hist = new Map();
    for (const pg of pages) for (const it of pg.items) {
      if (!it.str || !it.h) continue;
      const k = Math.round(it.h * 2) / 2;
      hist.set(k, (hist.get(k) || 0) + it.str.length);
    }
    let bodySize = 10, bestN = 0;
    for (const [k, n] of hist) if (n > bestN) { bestN = n; bodySize = k; }
    let text = "";
    const map = []; // per char: {p, i, o} or null for inserted separators
    const lines = []; // {start, end, page}
    const pageStarts = [];
    for (let pi = 0; pi < pages.length; pi++) {
      const page = pages[pi];
      pageStarts.push(text.length);
      let lineStart = text.length;
      let prev = null;
      const items = page.items;
      for (let ii = 0; ii < items.length; ii++) {
        const it = items[ii];
        if (!it.str) { if (it.hasEOL) { breakLine(); } continue; }
        if (prev) {
          const sameLine = Math.abs(it.y - prev.y) < Math.max(2, 0.5 * (prev.h || 10));
          if (!sameLine) breakLine();
          else {
            const gap = it.x - (prev.x + prev.w);
            if (gap > 0.15 * (it.h || 10) && !/\s$/.test(text) && !/^\s/.test(it.str)) push(" ", null);
          }
        }
        const small = it.h && it.h < bodySize * 0.93;
        for (let o = 0; o < it.str.length; o++) push(it.str[o], { p: pi, i: ii, o, small });
        prev = it;
        if (it.hasEOL) { breakLine(); prev = null; }
      }
      breakLine();
      push("\n", null); // page boundary

      function breakLine() {
        if (text.length > lineStart) lines.push({ start: lineStart, end: text.length, page: pi });
        // de-hyphenate: "trans-" + newline + "former" -> "transformer"
        if (/[a-z]-$/.test(text) && map[text.length - 1]) {
          map[text.length - 1] = Object.assign({}, map[text.length - 1], { soft: true });
          text = text.slice(0, -1) + "­"; // soft hyphen marker, removed later in sentence text
        } else if (text.length && !/\s$/.test(text)) {
          push(" ", null);
        }
        lineStart = text.length;
      }
    }
    function push(ch, m) { text += ch; map.push(m); }
    return { text, map, lines, pageStarts, bodySize };
  }

  // ---------- Sentence splitting ----------
  const ABBREV = /\b(e\.g|i\.e|et al|etc|fig|figs|eq|eqs|sec|secs|tab|vs|cf|approx|resp|no|nos|dr|prof|mr|ms|al|ref|refs|thm|lem|def|app|appx|ch|vol|pp|ca|incl|w\.r\.t|a\.k\.a)\.$/i;

  function splitSentences(text, boundaries) {
    boundaries = boundaries || new Set();
    const out = [];
    let start = 0;
    const n = text.length;
    for (let k = 0; k < n; k++) {
      if (boundaries.has(k) && k > start) { out.push({ start, end: k }); start = k; }
      const c = text[k];
      const isPageBreak = c === "\n";
      if (c === "." || c === "!" || c === "?" || isPageBreak) {
        if (!isPageBreak) {
          // next non-space char
          let j = k + 1;
          while (j < n && text[j] === " ") j++;
          if (j === k + 1 && j < n && !/["')\]]/.test(text[j])) continue; // no space after period (e.g. 3.5, a.b)
          if (j < n && !/[A-Z(\["'“]/.test(text[j])) continue;
          const before = text.slice(Math.max(start, k - 12), k + 1);
          if (ABBREV.test(before)) continue;
          if (/\b[A-Z]\.$/.test(before)) continue; // initials
          if (/\d\.$/.test(before) && /^\s*\d/.test(text.slice(k + 1, k + 4))) continue;
        } else {
          // Sentences may continue across page breaks: only split if previous text ends a sentence.
          const tail = text.slice(start, k).trimEnd();
          if (tail && !/[.!?:]["')\]]?$/.test(tail)) continue;
        }
        const end = k + 1;
        if (end > start) out.push({ start, end });
        start = end;
      }
    }
    if (start < n) out.push({ start, end: n });
    return out;
  }

  // ---------- Heuristic scoring ----------
  const P = (re, w) => ({ re, w });
  const PATTERNS = {
    goal: [
      P(/\b(in this (paper|work|study|article)|this (paper|work|study) (proposes|presents|introduces|studies|investigates|addresses|explores|aims|tackles))\b/i, 3),
      P(/\bwe (propose|present|introduce|study|investigate|address|explore|tackle|aim to|seek to|focus on|consider the problem)\b/i, 2.5),
      P(/\b(our|the) (main |primary |central )?(goal|aim|objective|purpose) (is|of|here)\b/i, 3),
      P(/\b(the (problem|task|question) of|remains? (an open|challenging|difficult|unclear)|(an )?open (problem|question|challenge))\b/i, 1.2),
      P(/\bhow (to|can|do|does|should)\b[^.]*\?/i, 1.2),
    ],
    novelty: [
      P(/\b(novel|for the first time|first (to|work|approach|method|study)|a new (method|approach|framework|paradigm|architecture|benchmark|dataset|objective|perspective))\b/i, 2.2),
      P(/\b(unlike|in contrast to|different from|as opposed to|compared to) (prior|previous|existing|earlier|most|standard|conventional)\b/i, 2.5),
      P(/\b(our (main |key |primary )?contributions?|we make the following contributions|(key|core|main) (insight|idea|innovation|observation))\b/i, 3),
      P(/\bto the best of our knowledge\b/i, 3),
      P(/\b(prior|previous|existing|current) (work|works|methods|approaches|models|systems) (fail|suffer|are limited|cannot|ignore|require|rely|struggle)/i, 1.5),
    ],
    method: [
      P(/\bwe (use|employ|adopt|train|fine-?tune|pre-?train|design|build|construct|formulate|model|parameteri[sz]e|optimi[sz]e|minimi[sz]e|maximi[sz]e|leverage|apply|compute|define|represent|encode|sample|initiali[sz]e|introduce a|augment|distill|combine|replace|extend)\b/i, 2),
      P(/\b(our (method|approach|model|framework|algorithm|architecture|system|pipeline|technique|objective|loss)|the proposed (method|approach|model|framework|algorithm|module))\b/i, 2),
      P(/\b(consists of|is composed of|is trained (on|with|using)|loss function|objective function|training objective|is (defined|computed|given|obtained|parameteri[sz]ed) (as|by|via))\b/i, 1.2),
      P(/\b(specifically|concretely|formally|to this end|to achieve this|in particular)\b/i, 0.8),
      P(/\bdefines? (two|three|four|several|\w+) (complementary |main |core |distinct )?(tasks?|settings?|tracks?|subtasks?|scenarios?)\b|\b(task|benchmark|dataset|setting|problem) (is defined|is formulated|consists|comprises|contains|requires)\b/i, 2.2),
      P(/\bgiven (an?|the) [^.]{3,220}?,\s*(the )?(model|agent|system|policy|learner|method)s? (must|should|is (asked|required) to|needs? to|has to|predicts?|generates?|outputs?)\b/i, 2.5),
      P(/\b(the )?(model|agent|system)s? (must|is (asked|required) to|needs? to) (predict|generate|produce|output|edit|answer|select)\b/i, 1.5),
      P(/\b(this|the|each) (task|benchmark|setting|metric) (evaluates|assesses|measures|tests|captures|quantifies)\b|\b(both|all) (tasks|settings) are evaluated\b/i, 1.8),
      P(/\b(is|are) (evaluated|measured|assessed|scored) (on|using|by|across|with|via)\b/i, 0.8),
      P(/\b(attention|transformer|encoder|decoder|embedding|gradient|regulari[sz]ation|contrastive|diffusion|policy|reward|tokeni[sz]er|backbone|fine-tuning|pre-training|retrieval|prompt)\b/i, 0.5),
    ],
    result: [
      P(/\d+(\.\d+)?\s?(%|percent|points?|pp)\b|\d+(\.\d+)?\s?%/i, 1.5),
      P(/\b(outperform(s|ed|ing)?|surpass(es|ed|ing)?|beats?|improv(es|ed|ing|ement|ements)|boost(s|ed)?|reduc(es|ed|ing|tion)|achiev(es|ed|ing)|attain(s|ed)?|matches|rivals)\b/i, 2),
      P(/\b(state[- ]of[- ]the[- ]art|sota|best (performance|results|accuracy)|new record|competitive (performance|results))\b/i, 2),
      P(/\b(results|experiments|evaluations?|ablations?|analys[ie]s|findings) (show|demonstrate|indicate|suggest|reveal|confirm|highlight|verify)\b/i, 2.5),
      P(/\bwe (find|found|observe|observed|show|demonstrate|empirically|verify|confirm) (that)?\b/i, 1.5),
      P(/\b(accuracy|f1|bleu|rouge|perplexity|top-1|top-5|auc|mAP|fid|win rate|pass@\d|exact match|speed-?up|throughput|latency|\d+(\.\d+)?\s?[x×] (faster|fewer|smaller|less|more))\b/i, 1),
      P(/\b(significantly|substantially|consistently|dramatically|by a (large|wide|significant) margin)\b/i, 1),
    ],
    limitation: [
      P(/\b(limitations?|drawbacks?|shortcomings?|caveats?|failure (cases|modes))\b/i, 2.5),
      P(/\b(future work|leave (it|this|[a-z ]+) (to|for) future|fails? to|does not (generali[sz]e|scale|handle|address|capture)|is limited (to|by)|restricted to|not (yet )?(able|applicable))\b/i, 2),
      P(/\b(however|unfortunately|although|nevertheless)\b[^.]*\b(our|the proposed|this (method|approach|model|work))\b/i, 1),
    ],
  };

  // ---- Mined rules (v0.2.0) ----
  // Mined from CSAbstruct (human-labelled CS abstracts) + 120 NeurIPS/ICML/ICLR/ACL/EMNLP/CVPR 2024-25 papers.
  // Weight = clip(0.8 + z/6, 1.2, 2.6) x MINED_SCALE, z = Monroe et al. (2008) log-odds z of the strongest
  // evidence phrase for the rule. Evidence for every rule: cue_phrases.csv
  const MINED_SCALE = 1.5; // tuned on CSAbstruct dev split (macro-F1)
  const MINED = {
    goal: [
      P(/\b(we|this (paper|work|study|research)) aims? to\b|\baim (of|is to)\b|\bwe aim\b/i, 2.39 * MINED_SCALE),
      P(/\b(our|the|main|primary) (goal|objective|purpose)\b|\b(goal|objective|purpose) of (this|our|the present)\b/i, 2.26 * MINED_SCALE),
      P(/\bthis (paper|work|article|chapter|research) (proposes|presents|discusses|provides|describes|develops|examines|investigates)\b/i, 1.88 * MINED_SCALE),
      P(/\binvestigates?\b|\bwe (study|examine|explore) (whether|how|the)\b/i, 1.5 * MINED_SCALE)
    ],
    novelty: [
      P(/\bour (main |key |primary )?contributions?\b|\bcontributions? (are|is) (summarized|as follows|threefold|twofold)\b|\bsummari[sz]ed as follows\b/i, 2.54 * MINED_SCALE),
      P(/\bwe (propose|present|introduce) a (novel|new)\b|\bnovel (method|framework|approach|technique|algorithm|paradigm)\b/i, 1.48 * MINED_SCALE)
    ],
    method: [
      P(/\b(first|then|next),? we\b(?! (further |also |then )?(evaluate|evaluated|compare|compared|test|tested|report|observe|find|found|show|demonstrate|conclude|assess|analy[sz]e)\b)|\bwe (first|then|further)\b(?! (evaluate|evaluated|compare|compared|test|tested|report|observe|find|found|show|demonstrate|conclude|assess|analy[sz]e)\b)/i, 2.29 * MINED_SCALE),
      P(/\bwe (use|apply|design|develop|formulate|calculate|sample|concatenate|decompose|retain|call)\b/i, 1.8 * MINED_SCALE),
      P(/\b(specifically|concretely),? we\b|\bto (achieve|accomplish|address) this,? we\b|\bin this section,? we (introduce|describe|present)\b/i, 1.37 * MINED_SCALE),
      P(/\bconsists of (two|three|four|\d+)\b|\bgiven an input\b|\ballows us to\b|\bthis (module|method|component)\b/i, 1.52 * MINED_SCALE),
      P(/\b(is|are|was|were) (used|computed|calculated|extracted|implemented|applied|trained|developed|constructed|designed|obtained|estimated)\b/i, 1.57 * MINED_SCALE),
      P(/\bwe (?!(also |further |then )?(evaluate|evaluated|compare|compared|test|tested|report|observe|find|found|show|demonstrate|conclude|assess|analy[sz]e)\b)[a-z]+(s|ed|e)?\b/i, 1.0) // broad cue: 'we' z=18.8 but precision 0.45, so a fixed low weight (tuned on CSAbstruct dev)
    ],
    result: [
      P(/\b(experimental |our |these |the )?results (show|indicate|demonstrate|suggest|reveal|confirm)\b|\bexperimental results\b|\bour (results|findings)\b/i, 2.59 * MINED_SCALE),
      P(/\bwe (also |further |then )?(compare|evaluate|assess|report|conclude)\b|\bin conclusion\b/i, 2.6 * MINED_SCALE),
      P(/\b(consistently|across all|significantly better|improvement over|superior performance|best performance|achieves the (best|highest)|second-best)\b/i, 2.31 * MINED_SCALE),
      P(/\b(shown|presented|reported) in (table|tab\.?|fig\.?|figure)\b|\b(table|tab\.) \d+ (shows|presents|reports)\b/i, 2.09 * MINED_SCALE),
      P(/\bthis (suggests|demonstrates|highlights|indicates)\b|\binterestingly\b|\bcan be attributed\b|\bperformance (gain|drop|improvement)s?\b/i, 1.6 * MINED_SCALE),
      P(/\b(more than|up to|over) \d+(\.\d+)?\s?(%|x|×|times|points)\b/i, 2.6 * MINED_SCALE)
    ],
    limitation: [
      P(/\b(several|some|a few|two|three|main|key|one) limitations?\b|\ba limitation\b|\bwe acknowledge\b/i, 1.88 * MINED_SCALE),
      P(/\bwe (did|do) not\b|\bwe plan to\b|\bremains? an open\b|\bbeyond the scope\b|\bdirections? for future\b/i, 2.11 * MINED_SCALE),
      P(/\b(although|while) (we|our)\b|\bfuture (work|research) (could|should|may|might|will)\b/i, 1.86 * MINED_SCALE)
    ],
  };
  for (const f of Object.keys(MINED)) PATTERNS[f].push(...MINED[f]);
  const SETUP_RE = /\b(batch size|learning rate|epochs?|warm-?up|weight decay|adamw?|optimizer|gpus?|nvidia|a100|h100|rtx|hyper-?parameters?|random seeds?|implementation details|we set|is set to|are set to|we follow)\b/i; // routine experimental setup: down-weighted
  // Abstract position prior: P(facet | first/middle/last third) / P(facet), CSAbstruct train.
  const POS_PRIOR = {"goal": [1.3, 1.24, 0.44], "method": [0.46, 1.6, 1.0], "result": [0.3, 0.6, 1.6], "novelty": [1.3, 1.24, 0.44], "limitation": [1, 1, 1]};
  const SECTION_PRIORS = {
    abstract:    { goal: 1.7, novelty: 1.5, method: 1.3, result: 1.6, limitation: 1.0 },
    introduction:{ goal: 1.3, novelty: 1.4, method: 0.8, result: 1.0, limitation: 0.6 },
    related:     { goal: 0.2, novelty: 0.5, method: 0.2, result: 0.2, limitation: 0.2 },
    method:      { goal: 0.5, novelty: 0.8, method: 1.5, result: 0.5, limitation: 0.7 },
    experiments: { goal: 0.4, novelty: 0.6, method: 0.45, result: 1.5, limitation: 1.0 },
    discussion:  { goal: 0.6, novelty: 0.8, method: 0.6, result: 1.1, limitation: 1.4 },
    limitations: { goal: 0.3, novelty: 0.3, method: 0.3, result: 0.5, limitation: 2.0 },
    conclusion:  { goal: 1.1, novelty: 1.0, method: 0.6, result: 1.3, limitation: 1.4 },
    body:        { goal: 1.0, novelty: 1.0, method: 1.0, result: 1.0, limitation: 1.0 },
  };
  const SKIP_SECTIONS = new Set(["front", "references", "acknowledgments", "appendix", "statements"]);

  function scoreSentence(s, section, selfNames, pos) {
    const t = s;
    const scores = {};
    for (const f of FACET_KEYS) {
      let sc = 0;
      for (const { re, w } of PATTERNS[f]) if (re.test(t)) sc += w;
      scores[f] = sc;
    }
    // Sentences about prior work, not the authors' own.
    const cites = (t.match(/\[\d+(?:[,–-]\s*\d+)*\]|\bet al\.|\(\w[^()]*\d{4}[a-z]?\)/g) || []).length;
    const selfRef = /\b(we|our|this (paper|work|study|benchmark|dataset|task))\b/i.test(t) ||
      /\b(the|this|each|both) (model|task)s? (must|is|are)\b/i.test(t) ||
      !!(selfNames && selfNames.some((n) => t.includes(n)));
    if (cites >= 2 && !selfRef) for (const f of FACET_KEYS) scores[f] *= 0.4;
    if (!selfRef) { scores.goal *= 0.4; scores.novelty *= 0.6; scores.method *= 0.7; }
    if (!/\d/.test(t) && !selfRef && !/\b(results|experiments|evaluations?)\b/i.test(t)) scores.result *= 0.5;
    if (/^(see|refer to)\b|\b(see|in) (appendix|supplementary|the appendix)\b/i.test(t)) for (const f of FACET_KEYS) scores[f] *= 0.4;
    if (SETUP_RE.test(t) || /\bwe (use|adopt|follow|employ|consider)\b[^.]{0,60}\b(datasets?|benchmarks?|data|splits?|metrics?|baselines?|version|vocabulary|checkpoints?)\b/i.test(t))
      for (const f of FACET_KEYS) scores[f] *= 0.5;
    // Pointer sentences carry no content of their own: "The results are shown in Fig. 3."
    if (/^(the |our |all |more |additional |detailed )?(results?|details|examples?|numbers|comparisons?|visuali[sz]ations?) (are|is) (shown|presented|reported|summari[sz]ed|provided|given|listed|illustrated) in (table|tab\.|fig|figure|appendix|section|sec\.)/i.test(t)
        && t.split(/\s+/).length < 16) for (const f of FACET_KEYS) scores[f] *= 0.2;
    const pri = SECTION_PRIORS[section] || SECTION_PRIORS.body;
    for (const f of FACET_KEYS) scores[f] *= pri[f];
    if (section === "abstract" && typeof pos === "number") {
      const third = pos < 0.34 ? 0 : pos <= 0.67 ? 1 : 2;
      for (const f of FACET_KEYS) scores[f] *= POS_PRIOR[f][third];
    }
    return scores;
  }

  function looksLikeJunk(t) {
    const words = t.split(/\s+/).filter(Boolean);
    if (words.length < 7 || words.length > 90) return true;
    if (/^(figure|fig\.|table|algorithm)\s*\d+/i.test(t)) return true; // captions
    if (/\b(equal contribution|contributed equally|corresponding author|work (was )?done (during|while)|project lead)\b/i.test(t)) return true; // author footnotes
    const letters = (t.match(/[A-Za-z]/g) || []).length;
    if (letters / t.length < 0.6) return true; // math / tables
    if (/(https?:\/\/|www\.|@\w+\.)/.test(t) && words.length < 15) return true;
    if (/\b(arxiv|preprint|proceedings|conference on|copyright|permission to make)\b/i.test(t) && words.length < 25) return true;
    return false;
  }

  // ---------- Rects ----------
  function rectsForRange(pages, map, start, end) {
    const byPage = new Map(); // p -> Map(itemIdx -> [minO, maxO])
    for (let k = start; k < end; k++) {
      const m = map[k];
      if (!m) continue;
      if (!byPage.has(m.p)) byPage.set(m.p, new Map());
      const items = byPage.get(m.p);
      const r = items.get(m.i);
      if (r) { r[0] = Math.min(r[0], m.o); r[1] = Math.max(r[1], m.o); } else items.set(m.i, [m.o, m.o]);
    }
    // Pick page with most items (Zotero highlights live on one page).
    let best = null, bestN = -1;
    for (const [p, items] of byPage) { if (items.size > bestN) { best = p; bestN = items.size; } }
    if (best === null) return null;
    const page = pages[best];
    const raw = [];
    for (const [ii, [a, b]] of byPage.get(best)) {
      const it = page.items[ii];
      const len = Math.max(1, it.str.length);
      const h = it.h || 10;
      const x0 = it.x + (it.w * a) / len;
      const x1 = it.x + (it.w * (b + 1)) / len;
      raw.push([x0, it.y - 0.22 * h, x1, it.y + 0.82 * h]);
    }
    // Group rects into text lines (subscripts/superscripts join their line), then merge touching rects.
    raw.sort((r1, r2) => (r2[3] - r1[3]) || (r1[0] - r2[0]));
    const lines = [];
    for (const r of raw) {
      const cy = (r[1] + r[3]) / 2;
      const L = lines.find((l) => cy > l.y0 - 1 && cy < l.y1 + 1 && r[0] < l.maxX + 40 && r[2] > l.minX - 40);
      if (L) { L.rects.push(r); L.minX = Math.min(L.minX, r[0]); L.maxX = Math.max(L.maxX, r[2]); }
      else lines.push({ y0: r[1], y1: r[3], minX: r[0], maxX: r[2], rects: [r] });
    }
    const merged = [];
    for (const L of lines) {
      L.rects.sort((p, q) => p[0] - q[0]);
      const h = L.y1 - L.y0;
      let cur = null;
      for (const r of L.rects) {
        if (cur && r[0] - cur[2] < 1.2 * h) { cur[2] = Math.max(cur[2], r[2]); }
        else { cur = [r[0], L.y0, r[2], L.y1]; merged.push(cur); }
      }
    }
    merged.sort((p, q) => (q[3] - p[3]) || (p[0] - q[0]));
    const lineCount = lines.length;
    const round = (v) => Math.round(v * 1000) / 1000;
    return { pageIndex: page.pageIndex, page: best, lineCount, rects: merged.map((r) => r.map(round)) };
  }

  // ---------- Main analysis ----------
  function analyze(pages, opts = {}) {
    const { text, map, lines, pageStarts } = assemble(pages);
    const selfNames = findSelfNames(text);

    // Sections from line headings
    const sectionAt = new Array(text.length).fill(null);
    let current = "front";
    let sawHeading = false;
    let sawReferences = false;
    const headingLines = [];
    const boundaries = new Set();
    let prevHeading = null;
    for (const L of lines) {
      const lineText = text.slice(L.start, L.end).trim();
      // Second line of a wrapped heading ("3.2.1 Synthetic Data Generation" / "Pipeline")
      if (prevHeading && lineText.split(/\s+/).length <= 3 && /^[A-Z]/.test(lineText) && !/[.,;:]$/.test(lineText)) {
        boundaries.add(L.end);
        headingLines.push({ ...L, section: null });
        for (let k = L.start; k < L.end; k++) sectionAt[k] = current;
        prevHeading = null;
        continue;
      }
      let h = detectHeading(text.slice(L.start, L.end), selfNames);
      prevHeading = h && h !== "appendix-maybe" ? L : null;
      if (h === "appendix-maybe") h = sawReferences ? "appendix" : null;
      if (h === "sub" || h === "body-heading") {
        boundaries.add(L.start); boundaries.add(L.end);
        headingLines.push({ ...L, section: null });
        if (h === "body-heading" && !sawReferences) current = "body";
        h = null;
      }
      if (h) {
        boundaries.add(L.start); boundaries.add(L.end);
        headingLines.push({ ...L, section: h });
        // after references, only appendix/acknowledgments change the section
        if (!sawReferences || h === "appendix" || h === "acknowledgments") current = h;
        sawHeading = true;
        if (h === "references") sawReferences = true;
      }
      for (let k = L.start; k < L.end; k++) sectionAt[k] = current;
    }
    if (!sawHeading) for (let k = 0; k < sectionAt.length; k++) sectionAt[k] = "body";
    const isHeadingLine = new Map(headingLines.map((h) => [h.start, h.end]));

    const sentences = [];
    for (const { start, end } of splitSentences(text, boundaries)) {
      // trim
      let a = start, b = end;
      while (a < b && /\s/.test(text[a])) a++;
      while (b > a && /\s/.test(text[b - 1])) b--;
      if (b <= a) continue;
      if (isHeadingLine.has(a) && isHeadingLine.get(a) >= b - 1) continue; // the heading itself
      // footnotes, captions and tables are set in a smaller font
      let smallN = 0, totalN = 0;
      for (let k = a; k < b; k++) if (map[k]) { totalN++; if (map[k].small) smallN++; }
      const mostlySmall = totalN && smallN / totalN > 0.5;
      let section = sectionAt[a] || sectionAt[Math.min(b - 1, sectionAt.length - 1)] || "body";
      // Unlabelled text before the abstract heading but on page 1 => front matter
      const clean = text.slice(a, b).replace(/­/g, "").replace(/\s+/g, " ").trim();
      const sent = { start: a, end: b, text: clean, section };
      if (SKIP_SECTIONS.has(section) && !(section === "front" && opts.includeFront)) { sent.skip = section; sentences.push(sent); continue; }
      if (mostlySmall && section !== "abstract") { sent.skip = "small"; sentences.push(sent); continue; }
      if (looksLikeJunk(clean)) { sent.skip = "junk"; sentences.push(sent); continue; }
      sent.scores = scoreSentence(clean, section, selfNames);
      sentences.push(sent);
    }
    // If no abstract heading found, the paragraph before "Introduction" is typically the abstract:
    if (!headingLines.some((h) => h.section === "abstract")) {
      const introIdx = sentences.findIndex((s) => s.section === "introduction");
      if (introIdx > 0) {
        for (let k = introIdx - 1, n = 0; k >= 0 && n < 12; k--, n++) {
          const s = sentences[k];
          if (s.skip === "front" && !looksLikeJunk(s.text) && s.text.split(/\s+/).length >= 10) {
            s.section = "abstract"; delete s.skip; s.scores = scoreSentence(s.text, "abstract", selfNames);
          }
        }
      }
    }
    // Re-score abstract sentences with their position inside the abstract.
    const absIdx = sentences.map((s, i) => (s.section === "abstract" ? i : -1)).filter((i) => i >= 0);
    absIdx.forEach((i, j) => {
      const s = sentences[i];
      s.pos = absIdx.length > 1 ? j / (absIdx.length - 1) : 0;
      if (!s.skip) s.scores = scoreSentence(s.text, "abstract", selfNames, s.pos);
    });
    return { text, map, pageStarts, selfNames, sentences, headings: headingLines.filter((h) => h.section).map((h) => ({ section: h.section, text: text.slice(h.start, h.end).trim(), page: h.page })) };
  }

  // Choose which sentences to highlight.
  // labels: optional Map(sentenceIndex -> {facet, importance}) from an LLM.
  function select(analysis, pages, opts = {}) {
    const density = opts.density || "medium";
    const perPage = { low: 1.2, medium: 2.2, high: 3.5 }[density] || 2.2;
    const enabled = opts.facets || FACET_KEYS;
    const nPages = pages.length;
    const budget = Math.max(8, Math.min(70, Math.round(perPage * Math.min(nPages, 14) + 4)));
    const share = { goal: 0.14, novelty: 0.16, method: 0.3, result: 0.3, limitation: 0.1 };
    const minScore = opts.labels ? 0 : 2.0;

    const cands = [];
    analysis.sentences.forEach((s, idx) => {
      if (s.skip) return;
      let facet, score;
      if (opts.labels) {
        const lab = opts.labels.get(idx);
        if (!lab || !lab.facet || lab.facet === "none" || !FACETS[lab.facet]) return;
        facet = lab.facet;
        const pri = (SECTION_PRIORS[s.section] || SECTION_PRIORS.body)[facet];
        score = (lab.importance || 1) * 2 * Math.sqrt(pri) + (s.scores ? s.scores[facet] * 0.2 : 0);
      } else {
        facet = null; score = 0;
        for (const f of FACET_KEYS) if (s.scores[f] > score) { score = s.scores[f]; facet = f; }
      }
      if (!facet || !enabled.includes(facet) || score < minScore) return;
      cands.push({ idx, facet, score });
    });

    const quota = {};
    const totalShare = enabled.reduce((a, f) => a + share[f], 0);
    for (const f of enabled) quota[f] = Math.max(2, Math.round((budget * share[f]) / totalShare));

    const chosen = [];
    const pageCount = new Map();
    const pageCap = Math.ceil(perPage * 1.8) + 1;
    cands.sort((a, b) => b.score - a.score);
    for (const c of cands) {
      if (quota[c.facet] <= 0) continue;
      const s = analysis.sentences[c.idx];
      const geom = rectsForRange(pages, analysis.map, s.start, s.end);
      if (!geom || !geom.rects.length) continue;
      if (geom.lineCount > Math.max(6, s.text.split(/\s+/).length / 3)) continue; // tables / scattered text
      const pc = pageCount.get(geom.page) || 0;
      if (pc >= pageCap && s.section !== "abstract") continue;
      quota[c.facet]--;
      pageCount.set(geom.page, pc + 1);
      const top = Math.max(0, pages[geom.page].height - Math.max(...geom.rects.map((r) => r[3])));
      const offset = Math.max(0, s.start - analysis.pageStarts[geom.page]);
      chosen.push({ ...c, text: s.text, section: s.section, start: s.start, ...geom,
        pageLabel: pages[geom.page].pageLabel, sortIndex: sortIndex(geom.pageIndex, offset, top) });
    }
    chosen.sort((a, b) => a.start - b.start);
    return chosen;
  }

  // Candidate sentences worth sending to an LLM (keeps token use small).
  function llmCandidates(analysis) {
    return analysis.sentences
      .map((s, idx) => ({ idx, s }))
      .filter(({ s }) => !s.skip && (s.section !== "related"))
      .map(({ idx, s }) => ({ idx, section: s.section, text: s.text.slice(0, 400) }));
  }

  function sortIndex(pageIndex, offset, top) {
    const pad = (n, w) => String(Math.max(0, Math.floor(n))).padStart(w, "0").slice(-w);
    return `${pad(pageIndex, 5)}|${pad(offset, 6)}|${pad(top, 5)}`;
  }

  return { FACETS, FACET_KEYS, assemble, splitSentences, detectHeading, analyze, select, llmCandidates, rectsForRange, sortIndex, scoreSentence };
})();

if (typeof module !== "undefined") module.exports = SmartSkimCore;
