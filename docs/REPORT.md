# Smart Skim v0.2.0: rules mined from top-venue ML papers

## What was done

The built-in rules (no AI) were extended with cue phrases mined from two sources:

- **CSAbstruct**: 1668 training abstracts (11,333 sentences) where humans labelled every sentence as objective, method, result or background. Objective was mapped to Goal.
- **150 arXiv papers accepted at NeurIPS, ICML, ICLR, ACL, EMNLP and CVPR (2024–2025)**, 25 per venue, sampled with a fixed seed from 867 candidates whose arXiv comments state acceptance (workshops and Findings excluded). Text was extracted with the plugin's own `core.js`, as in Zotero. Weak labels came from section headings: Method sections, Experiments sections (Result), Limitations sections (Limitation), and the sentences of "our contributions" lists in introductions (Novelty).

Thirty venue papers (5 per venue) and CSAbstruct's test split (226 abstracts) were held out from mining. For each facet, 1–4-word phrases were ranked with the weighted log-odds ratio with an informative Dirichlet prior (Monroe et al., 2008). Phrases were kept at z > 3, appearing in at least 5 abstracts or papers. Topic words (model and dataset names), math notation and ethics-statement phrases were then removed by hand. The surviving phrases were folded into 21 regular-expression rules; each rule's weight comes from its strongest phrase's z, times one global scale tuned on CSAbstruct's dev split.

Every phrase, with its z-scores, source and rule, is in `cue_phrases.csv`. The 150 papers are listed in `corpus_papers.csv`.

Strongest new cues per facet:
- Goal: “aim”, “goal”, “objective”, “aims”, “purpose”, “paper presents”
- Novelty: “contributions”, “our contributions”, “summarized as follows”, “main contributions”, “we propose a novel”, “propose a novel”
- Method: “we”, “then”, “we use”, “we then”, “first we”, “used”
- Result: “<num> %”, “we evaluate”, “results show”, “we compare”, “experimental results”, “consistently”
- Limitation: “we plan”, “several limitations”, “remains an open”, “direction for future”, “future work could”, “we did not”

Other changes the data pointed to:
- **Abstract position prior.** In CSAbstruct, Result sentences sit at the end of abstracts and Goal sentences at the start. Each facet's score is multiplied by P(facet | first, middle or last third) / P(facet); Result gets ×0.3 in the first third and ×1.6 in the last.
- **Setup sentences down-weighted** (×0.5). Experiments sections are full of setup details ("batch size", "learning rate", "epochs", GPU names, "we use … dataset") that ranked high for the Result label but are not findings.
- **Ethics, broader-impact and reproducibility statements are skipped.** They had been read as Limitations sections; "ethical" was the third-strongest Limitation phrase before the fix.
- **Author footnotes are skipped** ("equal contribution", "corresponding author").
- **Pointer sentences are suppressed** ("The results are shown in Fig. 3.").

## Results

### Human labels: CSAbstruct test split (never used for mining or tuning)

Sentence classification with the plugin's threshold (score ≥ 2.0); Novelty predictions count as Goal. The 95% CI of the macro-F1 gain is [0.111, 0.166] (paired bootstrap over abstracts, 2,000 resamples).

| facet | n | P_before | R_before | F1_before | P_after | R_after | F1_after |
|---|---|---|---|---|---|---|---|
| goal | 155 | 0.457 | 0.51 | 0.482 | 0.515 | 0.561 | 0.537 |
| method | 421 | 0.617 | 0.069 | 0.124 | 0.748 | 0.254 | 0.379 |
| result | 219 | 0.65 | 0.365 | 0.468 | 0.797 | 0.447 | 0.573 |
| macro | 795 |  |  | 0.358 |  |  | 0.496 |

### Weak labels: 30 held-out venue papers, phrase evidence only

Sentences were scored without the section weighting, so the comparison with section-based labels is not circular. These labels are noisy: many sentences in an Experiments section are not results, so absolute precision is low for both versions. The comparison between versions is the point.

| facet | n_weak | P_before | R_before | P_after | R_after |
|---|---|---|---|---|---|
| novelty | 114 | 0.328 | 0.167 | 0.339 | 0.184 |
| method | 1100 | 0.28 | 0.114 | 0.302 | 0.169 |
| result | 1403 | 0.481 | 0.138 | 0.52 | 0.23 |
| limitation | 123 | 0.215 | 0.163 | 0.228 | 0.228 |

### Full plugin selection on the 30 held-out papers (medium density)

"Plausible section" means the highlight sits where that facet is expected; for example, a Result in the Abstract, Experiments, Discussion or Conclusion.

| measure | before | after |
|---|---|---|
| highlights_per_paper | 22.4 | 25.8 |
| goal_per_paper | 4.2 | 4.0 |
| novelty_per_paper | 1.37 | 1.6 |
| method_per_paper | 6.47 | 8.6 |
| result_per_paper | 8.63 | 9.6 |
| limitation_per_paper | 1.73 | 1.97 |
| plausible_section_share | 0.872 | 0.843 |
| footnote_ethics_setup_highlights | 5.0 | 2.0 |
| papers_with_limitation | 24.0 | 26.0 |

## What to keep in mind

- **More highlights, fewer in a plausible section.** The new rules give more Method and Result highlights per paper, because more sentences now clear the score threshold; the plausible-section share fell from 0.872 to 0.843. Inspection showed many "implausible" ones are fine (a limitation stated inside an Experiments section, a finding in an unnamed section), but some setup sentences remain.
- **The venue numbers are somewhat optimistic.** Two fixes (evaluation sentences counted as Method; pointer sentences) came from inspecting the held-out venue papers. A third fix (setup sentences) was chosen on 30 training papers. CSAbstruct's test split played no part in any of them.
- **Ceiling of phrase rules.** CSAbstruct labels any "how it was done" sentence as Method, and most of those carry no cue phrase, so Method recall stays at 0.254. The optional local AI mode (Ollama) judges sentences by meaning and is not limited this way.
- **Novelty and Limitation rest on weak labels only.** They come from contributions lists and Limitations sections, with no human-labelled test set.
- **No regressions on the four earlier test papers.** On Transformer, LoRA, DPO and ChartEditBench, the highlight counts are about the same and the ChartEditBench §3.1 task definitions are still selected; "ChartEditBench defines two complementary tasks…" no longer makes the per-page cap. The mock-Zotero end-to-end tests and the Ollama tests pass.
