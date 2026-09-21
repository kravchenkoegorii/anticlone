import { ProgrammingLanguage } from '@antiplagiarism/contracts';
import { describe, expect, it } from 'vitest';

import { mapLanguage } from './analyzer-client.service.js';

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
