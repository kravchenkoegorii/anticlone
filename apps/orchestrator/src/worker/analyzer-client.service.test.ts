import { ProgrammingLanguage } from '@antiplagiarism/contracts';
import { describe, expect, it } from 'vitest';

import { mapAlgorithm, mapLanguage } from './analyzer-client.service.js';

describe('mapLanguage', () => {
  it.each([
    ['JAVASCRIPT', ProgrammingLanguage.JAVASCRIPT],
    ['TYPESCRIPT', ProgrammingLanguage.TYPESCRIPT],
    ['PYTHON', ProgrammingLanguage.PYTHON],
    ['JAVA', ProgrammingLanguage.JAVA],
    ['GO', ProgrammingLanguage.GO],
  ])('maps %s to the analyzer protobuf enum', (input, expected) => {
    expect(mapLanguage(input)).toBe(expected);
  });

  it('does not silently assign an unsupported language to a known analyzer', () => {
    expect(mapLanguage('RUST')).toBe(ProgrammingLanguage.UNSPECIFIED);
  });
});

describe('mapAlgorithm', () => {
  it.each([
    ['EXACT_HASH'],
    ['CHARACTER_NGRAM_JACCARD'],
    ['TOKEN_NGRAM_JACCARD'],
    ['WINNOWING'],
    ['GREEDY_STRING_TILING'],
    ['LONGEST_COMMON_SUBSEQUENCE'],
    ['AST_SUBTREE'],
    ['TREE_EDIT_DISTANCE'],
    ['LEVENSHTEIN'],
  ])('maps %s to a concrete protobuf algorithm', (input) => {
    expect(mapAlgorithm(input)).not.toBe(0);
  });
});
