# Known limitations

- Similarity is a review signal, not evidence of plagiarism and not an automated verdict.
- Each assignment is single-language: JavaScript, TypeScript, Python, Java or Go. C, C++ and C# are intentionally not part of the current scope.
- The eight core algorithms operate on parser-supported representations. The comparison workspace currently exposes original, normalized and token views; persisted AST display is still future work.
- Candidate filters trade comparison volume for recall. All-pairs remains the exact baseline for smaller cohorts.
- The synthetic corpus and benchmark generators support reproducible experiments, but final calibrated thresholds, scalability limits and thesis results must be measured on the frozen experiment protocol.
- Graph-based similarity and groups visualization are excluded from the approved scope.
