# Research protocol

## Operational definitions

- **Similarity** — a normalized value in `[0, 1]` produced by one comparison method for two submissions under a recorded representation and parameter set.
- **Candidate** — a submission pair selected for one or more expensive comparison methods; candidate selection is not itself a similarity algorithm.
- **Match** — a concrete pair of corresponding source ranges reported as evidence by an algorithm.
- **Group** — a connected or clustered set of submissions derived from pairwise similarities under an explicitly recorded rule.
- **Review decision** — an instructor-authored label such as `needs investigation`, `expected similarity`, or `reviewed`; it is separate from algorithm output.

## Primary hypotheses

1. Token and AST representations are more robust than raw text to identifier renaming and formatting changes.
2. Winnowing and Greedy String Tiling provide a better accuracy/cost trade-off for partial copying than full-sequence LCS.
3. Tree Edit Distance improves recall for structural edits but has a substantially higher time and memory cost.
4. A calibrated hybrid score improves PR-AUC and F1 over every individual method without hiding algorithm-level evidence.

## Metrics

Primary quality metrics are PR-AUC and F1 on a frozen test split. Secondary quality metrics are precision, recall, ROC-AUC, false-positive rate, false-negative rate, and robustness by mutation family. Performance metrics are wall-clock duration, peak memory, throughput, processed candidate pairs, and scaling by analyzer replica count.

Thresholds and hybrid weights are selected only on training/validation data. The test manifest is frozen before final evaluation. Base solutions, not mutations, are split across datasets to prevent leakage.

## Contribution boundary

The research contribution is the controlled comparison of representations and eight algorithms, mutation-aware evaluation, cost/quality analysis, and evidence-preserving hybrid calibration. Upload, authentication, storage, orchestration, exports, and the review interface are engineering support that makes the experiment reproducible and usable.

## Experiment tooling in the repository

- `pnpm corpus:generate` builds the synthetic corpus from the
  [corpus manifest](../benchmarks/corpus-v1/manifest.json).
- `pnpm experiment:prepare` regenerates the corpus and writes pilot run metadata to
  `benchmarks/raw/` using [pilot.json](../benchmarks/experiments/pilot.json).
  The prepared record has status `READY_FOR_EXECUTION` and an empty `rawResults` array.
- Once labeled scores have been collected, run
  `node benchmarks/analysis/summarize-experiment.mjs <run-json>` to summarize them.
- `pnpm experiment:compare` executes nine variants on the same labeled pairs in the
  validation split. Pass `train` or `test` to select that split. Preserve the frozen
  test split until parameters and hypotheses are fixed.
- The runner compares token n-gram Jaccard, flattened AST n-gram Jaccard, ordered subtree
  hash Jaccard, AST sequence edit distance, exact ordered tree edit distance, and default
  versus full-input LCS and GST. Named node kinds and child order determine subtree hashes.
  Exact TED uses the Zhang–Shasha recurrence with unit costs and skips trees above 500
  nodes including the synthetic project root by default. Use
  `pnpm experiment:compare validation --ted-max-nodes=0` for full trees.
- The run JSON in `benchmarks/raw/` records scores, preparation and comparison timings,
  prefix use, skipped cases, versions, and an input hash. Use an immutable Git revision
  for reported results. Compare variants over the same scored cases when coverage differs.
  The synthetic pilot has few hard negatives and some mutation families are simple textual
  transformations. Use it to exercise the pipeline before drawing accuracy conclusions.
- From `apps/analyzer-go`, run
  `go test ./internal/similarity -run '^$' -bench BenchmarkTokenLimits -benchmem`
  to compare LCS and GST with and without truncation on a deterministic 1,600-token pair.

The [GitLab laboratory study](gitlab-lab-study.md) documents the separate observational
experiment on local, unlabeled student submissions with per-method size limits disabled.
