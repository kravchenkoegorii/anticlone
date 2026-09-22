import { describe, expect, it } from 'vitest';

import {
  renderCsvReport,
  renderHtmlReport,
  renderPdfReport,
  type ReportData,
} from './report.service.js';

const fixture: ReportData = {
  runId: 'run-1',
  assignment: 'Functions lab',
  status: 'COMPLETED',
  configuration: { representation: 'tokens', scope: 'project' },
  pairs: [
    {
      left: 'Alice, A.',
      right: 'Bob',
      score: 0.86,
      scores: { EXACT_HASH: 0, WINNOWING: 0.86 },
      reviewLabel: 'SUSPICIOUS',
      reviewComment: 'Review with the course instructor.',
      fragments: [
        {
          algorithm: 'WINNOWING',
          leftFilePath: 'main.ts',
          leftStartLine: 4,
          rightFilePath: 'main.ts',
          rightStartLine: 8,
        },
      ],
    },
  ],
};

describe('report renderers', () => {
  it('escapes CSV and creates a self-contained HTML report', () => {
    expect(renderCsvReport(fixture)).toContain('"Alice, A."');
    expect(renderCsvReport(fixture)).toContain('WINNOWING');
    expect(renderCsvReport(fixture)).toContain('SUSPICIOUS');
    expect(renderHtmlReport(fixture)).toContain('<!doctype html>');
    expect(renderHtmlReport(fixture)).toContain('&quot;representation&quot;: &quot;tokens&quot;');
  });

  it('creates a valid PDF document', async () => {
    await expect(renderPdfReport(fixture)).resolves.toMatchObject({
      0: 0x25,
      1: 0x50,
      2: 0x44,
      3: 0x46,
    });
  });
});
