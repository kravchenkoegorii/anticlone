import { describe, expect, it, vi } from 'vitest';

import { ComparisonSourceService } from './comparison-source.service.js';

describe('ComparisonSourceService', () => {
  it('retrieves both source bundles for an authorized comparison', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      leftSubmission: { studentName: 'Alice', sourceBundleKey: 'source/alice.gz' },
      rightSubmission: { studentName: 'Bob', sourceBundleKey: 'source/bob.gz' },
    });
    const readSourceBundle = vi
      .fn()
      .mockResolvedValueOnce({ submissionKey: 'alice', files: [{ path: 'main.ts', content: 'a' }] })
      .mockResolvedValueOnce({ submissionKey: 'bob', files: [{ path: 'main.ts', content: 'b' }] });
    const service = new ComparisonSourceService(
      { client: { comparisonResult: { findFirst } } } as never,
      { readSourceBundle } as never,
    );

    await expect(service.get('instructor-id', 'result-id')).resolves.toEqual({
      left: { studentName: 'Alice', files: [{ path: 'main.ts', content: 'a' }] },
      right: { studentName: 'Bob', files: [{ path: 'main.ts', content: 'b' }] },
    });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(readSourceBundle).toHaveBeenNthCalledWith(1, 'source/alice.gz');
    expect(readSourceBundle).toHaveBeenNthCalledWith(2, 'source/bob.gz');
  });
});
