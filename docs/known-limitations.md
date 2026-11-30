# Known limitations

- Similarity is a review signal, not evidence of plagiarism and not an automated verdict.
- Each assignment is single-language: JavaScript, TypeScript, Python, Java or Go. C, C++ and C# are intentionally not part of the current scope.
- The eight core algorithms operate on parser-supported representations. The comparison workspace currently exposes original, normalized and token views; persisted AST display is still future work.
- Standard AST methods compare flattened node kinds using n-gram Jaccard or sequence edit distance. Ordered subtree hashing and exact ordered tree edit distance are available in the research runner.
- Positive LCS, GST and AST sequence edit limits compare a prefix per unit. The run dialog exposes the limits and the jobs report affected pair counts. A limit of zero allows full input and can substantially increase runtime.
- Candidate filters trade comparison volume for recall. All-pairs remains the exact baseline for smaller cohorts.
- The synthetic corpus and benchmark generators support reproducible experiments, but final calibrated thresholds, scalability limits and thesis results must be measured on the frozen experiment protocol.
- Graph-based similarity and groups visualization are excluded from the approved scope.
