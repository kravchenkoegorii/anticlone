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
