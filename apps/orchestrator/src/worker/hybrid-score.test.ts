import { describe, expect, it } from 'vitest';

import { hybridScore } from './hybrid-score.js';

describe('hybridScore', () => {
  it('uses core algorithm weights and excludes research-only baselines', () => {
    expect(
      hybridScore([
        { algorithm: 'EXACT_HASH', score: 1, weight: 2 },
        { algorithm: 'WINNOWING', score: 0.4, weight: 1 },
        { algorithm: 'LEVENSHTEIN', score: 1, weight: 100 },
      ]),
    ).toBeCloseTo(0.8);
  });
});
