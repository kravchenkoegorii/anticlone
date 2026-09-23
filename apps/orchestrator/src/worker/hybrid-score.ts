const coreAlgorithms = new Set([
  'EXACT_HASH',
  'CHARACTER_NGRAM_JACCARD',
  'TOKEN_NGRAM_JACCARD',
  'WINNOWING',
  'GREEDY_STRING_TILING',
  'LONGEST_COMMON_SUBSEQUENCE',
  'AST_SUBTREE',
  'TREE_EDIT_DISTANCE',
]);

export interface WeightedScore {
  algorithm: string;
  score: number;
  weight: number;
}

// Hybrid score is deliberately a transparent weighted mean. Scores outside
// the eight core methods (for example Levenshtein research baseline) do not
// silently influence the product score.
export function hybridScore(scores: WeightedScore[]): number {
  const eligible = scores.filter(
    (score) =>
      coreAlgorithms.has(score.algorithm) && Number.isFinite(score.score) && score.weight > 0,
  );
  if (eligible.length === 0) return 0;
  const totalWeight = eligible.reduce((total, score) => total + score.weight, 0);
  return eligible.reduce((total, score) => total + score.score * score.weight, 0) / totalWeight;
}
