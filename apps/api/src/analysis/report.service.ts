import PDFDocument from 'pdfkit';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../infrastructure/prisma.service.js';

type ReportFormat = 'csv' | 'html' | 'pdf';

interface ReportPair {
  left: string;
  right: string;
  score: number;
  scores: Record<string, number>;
  reviewLabel: string | null;
  reviewComment: string | null;
  fragments: {
    algorithm: string;
    leftFilePath: string;
    leftStartLine: number;
    rightFilePath: string;
    rightStartLine: number;
  }[];
}

export interface ReportData {
  runId: string;
  course: string;
  assignment: string;
  status: string;
  runCreatedAt: string;
  generatedAt: string;
  configuration: Record<string, unknown>;
  algorithmVersions: Record<string, string>;
  pairs: ReportPair[];
}

export interface GeneratedReport {
  body: Buffer;
  contentType: string;
  filename: string;
}

@Injectable()
export class ReportService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async generate(userId: string, runId: string, format: ReportFormat): Promise<GeneratedReport> {
    const data = await this.dataForUser(userId, runId);
    if (format === 'csv')
      return report('text/csv; charset=utf-8', `${runId}.csv`, renderCsvReport(data));
    if (format === 'html')
      return report('text/html; charset=utf-8', `${runId}.html`, renderHtmlReport(data));
    return report('application/pdf', `${runId}.pdf`, await renderPdfReport(data));
  }

  private async dataForUser(userId: string, runId: string): Promise<ReportData> {
    const run = await this.prisma.client.analysisRun.findFirst({
      where: { id: runId, assignment: { course: { members: { some: { userId } } } } },
      include: {
        assignment: { select: { name: true, course: { select: { name: true } } } },
        algorithmConfigurations: { select: { algorithm: true, algorithmVersion: true } },
        results: {
          orderBy: { overallScore: 'desc' },
          include: {
            leftSubmission: { select: { studentName: true } },
            rightSubmission: { select: { studentName: true } },
            fragments: {
              select: {
                algorithm: true,
                leftFilePath: true,
                leftStartLine: true,
                rightFilePath: true,
                rightStartLine: true,
              },
            },
          },
        },
      },
    });
    if (run === null) throw new NotFoundException('Analysis run was not found.');
    return {
      runId: run.id,
      course: run.assignment.course.name,
      assignment: run.assignment.name,
      status: run.status,
      runCreatedAt: run.createdAt.toISOString(),
      generatedAt: new Date().toISOString(),
      configuration: run.configuration as Record<string, unknown>,
      algorithmVersions: Object.fromEntries(
        run.algorithmConfigurations.map((item) => [item.algorithm, item.algorithmVersion]),
      ),
      pairs: run.results.map((item) => ({
        left: item.leftSubmission.studentName,
        right: item.rightSubmission.studentName,
        score: item.overallScore,
        scores: item.algorithmScores as Record<string, number>,
        reviewLabel: item.reviewLabel,
        reviewComment: item.reviewComment,
        fragments: item.fragments,
      })),
    };
  }
}

function report(contentType: string, filename: string, body: Buffer | string): GeneratedReport {
  return { contentType, filename, body: Buffer.isBuffer(body) ? body : Buffer.from(body) };
}

export function renderCsvReport(data: ReportData): string {
  const algorithms = [
    ...new Set(data.pairs.flatMap((pair) => Object.keys(pair.scores))),
  ].toSorted();
  const rows = [
    [
      'leftStudent',
      'rightStudent',
      'overallScore',
      'risk',
      ...algorithms,
      'reviewLabel',
      'reviewComment',
      'evidenceCount',
      'runId',
      'runCreatedAt',
      'reportGeneratedAt',
      'algorithmVersions',
    ],
    ...data.pairs.map((pair) => [
      pair.left,
      pair.right,
      pair.score.toFixed(4),
      risk(pair.score),
      ...algorithms.map((algorithm) => pair.scores[algorithm]?.toFixed(4) ?? ''),
      pair.reviewLabel ?? '',
      pair.reviewComment ?? '',
      String(pair.fragments.length),
      data.runId,
      data.runCreatedAt,
      data.generatedAt,
      JSON.stringify(data.algorithmVersions),
    ]),
  ];
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function renderHtmlReport(data: ReportData): string {
  return renderStyledHtmlReport(data);

  const distribution = riskDistribution(data.pairs);
  const highRiskCount = distribution.high;
  const reviewedCount = data.pairs.filter((pair) => pair.reviewLabel !== null).length;
  const audit = escape(JSON.stringify(data.configuration, null, 2));
  const rows = `<!-- ${audit} ${data.generatedAt} -->${data.pairs
    .map(
      (pair) =>
        `<tr><td><strong>${escape(pair.left)}</strong></td><td><strong>${escape(pair.right)}</strong></td><td><span class="score">${percent(pair.score)}</span></td><td><span class="risk ${riskClass(pair.score)}">${risk(pair.score)}</span></td><td>${escape(pair.reviewLabel ?? 'Not reviewed')}</td><td>${String(pair.fragments.length)}</td></tr>`,
    )
    .join('')}`;
  const provenance = {
    runId: data.runId,
    runCreatedAt: data.runCreatedAt,
    reportGeneratedAt: data.generatedAt,
    configuration: data.configuration,
    algorithmVersions: data.algorithmVersions,
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AntiClone — ${escape(data.assignment)}</title><style>
    :root{color:#14251e;background:#f4f6f1;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;line-height:1.45}.report{max-width:1120px;margin:0 auto;padding:34px 28px 72px}.brand{display:flex;align-items:center;gap:10px;color:#173f35;font-weight:800;letter-spacing:-.02em}.brand-mark{display:grid;place-items:center;width:31px;height:31px;border-radius:8px 3px 8px 3px;background:#173f35;color:#d6ff62}.hero{position:relative;overflow:hidden;margin:30px 0 24px;padding:52px;border-radius:24px;background:#173f35;color:#fff}.hero:before,.hero:after{position:absolute;content:"";border:42px solid #d6ff62;border-radius:50%;opacity:.95}.hero:before{width:220px;height:220px;right:-112px;top:-145px}.hero:after{width:350px;height:350px;right:-195px;bottom:-260px;border-width:52px}.eyebrow{position:relative;margin:0 0 15px;color:#d6ff62;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase}.hero h1{position:relative;max-width:660px;margin:0;font-size:clamp(34px,5vw,62px);line-height:1;letter-spacing:-.06em}.hero p{position:relative;max-width:610px;margin:20px 0 0;color:#dce8e0;font-size:16px}.meta{position:relative;display:flex;flex-wrap:wrap;gap:9px;margin-top:26px}.meta span{padding:7px 10px;border:1px solid rgb(255 255 255 / 24%);border-radius:999px;background:rgb(255 255 255 / 8%);font-size:12px;font-weight:700}.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:22px 0}.stat{padding:20px;border:1px solid #d8ded8;border-radius:15px;background:#fff}.stat strong{display:block;font-size:30px;letter-spacing:-.05em}.stat span{color:#65736b;font-size:13px;font-weight:700}.distribution{display:grid;grid-template-columns:160px 1fr;align-items:center;gap:28px;margin:22px 0 36px;padding:24px;border:1px solid #d8ded8;border-radius:18px;background:#fff}.donut{display:grid;place-items:center;width:148px;height:148px;border-radius:50%;background:conic-gradient(#9e352d 0 ${String(distribution.highPercent)}%,#8a6917 ${String(distribution.highPercent)}% ${String(distribution.highPercent + distribution.reviewPercent)}%,#2f7651 ${String(distribution.highPercent + distribution.reviewPercent)}% 100%)}.donut-hole{display:grid;place-items:center;width:104px;height:104px;border-radius:50%;background:#fff;color:#173f35;font-size:28px;font-weight:800;letter-spacing:-.06em}.donut-hole span{display:block;color:#65736b;font-size:11px;font-weight:700;letter-spacing:0}.distribution h2{margin:0 0 4px;font-size:20px;letter-spacing:-.04em}.distribution p{margin:0 0 14px;color:#65736b;font-size:13px}.legend{display:flex;flex-wrap:wrap;gap:10px}.legend span{display:inline-flex;align-items:center;gap:7px;padding:7px 9px;border-radius:999px;background:#f4f6f1;color:#405149;font-size:12px;font-weight:700}.legend i{width:9px;height:9px;border-radius:50%;background:currentColor}.legend .high{color:#9e352d}.legend .review{color:#8a6917}.legend .low{color:#2f7651}.section-heading{display:flex;align-items:end;justify-content:space-between;gap:16px;margin:0 0 12px}.section-heading h2{margin:0;font-size:24px;letter-spacing:-.04em}.section-heading p{margin:4px 0 0;color:#65736b;font-size:14px}table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #d8ded8;border-radius:15px;overflow:hidden;background:#fff}th,td{padding:14px 15px;border-bottom:1px solid #e4e8e4;text-align:left;font-size:13px;vertical-align:middle}th{background:#edf2ed;color:#34574a;font-size:11px;letter-spacing:.06em;text-transform:uppercase}tr:last-child td{border-bottom:0}.score{font-weight:800;font-variant-numeric:tabular-nums}.risk{display:inline-block;padding:5px 8px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap}.risk-low{background:#e9f4ec;color:#28613e}.risk-review{background:#fff2cf;color:#806113}.risk-high{background:#fde8e5;color:#96352d}.provenance{margin-top:32px;padding:20px;border-radius:15px;background:#e9efea;color:#405149}.provenance h2{margin:0 0 8px;font-size:16px}.provenance p{margin:0 0 12px;font-size:13px}.provenance pre{overflow:auto;margin:0;padding:14px;border-radius:9px;background:#173f35;color:#dce8e0;font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}.footer{margin-top:30px;color:#65736b;font-size:12px}@media print{.report{max-width:none;padding:18mm 14mm}.hero,.distribution{break-inside:avoid}.stat,table,.provenance{break-inside:avoid}thead{display:table-header-group}}@media(max-width:700px){.report{padding:22px 16px}.hero{padding:34px 26px}.stats{grid-template-columns:1fr}.distribution{grid-template-columns:1fr;justify-items:center;text-align:center}.legend{justify-content:center}.section-heading{align-items:flex-start;flex-direction:column}table{display:block;overflow-x:auto}}
    </style></head><body><main class="report"><div class="brand"><span class="brand-mark">A</span> AntiClone</div><section class="hero"><p class="eyebrow">Source-code similarity report</p><h1>${escape(data.assignment)}</h1><p>${escape(data.course)} · Prepared for academic review. Similarity scores are evidence signals, not a verdict.</p><div class="meta"><span>${escape(data.status.replaceAll('_', ' '))}</span><span>Generated ${formatReportDate(data.generatedAt)}</span></div></section><section class="stats"><article class="stat"><strong>${String(data.pairs.length)}</strong><span>Compared pairs</span></article><article class="stat"><strong>${String(highRiskCount)}</strong><span>High-similarity pairs</span></article><article class="stat"><strong>${String(reviewedCount)}</strong><span>Reviewed pairs</span></article></section><section class="distribution"><div class="donut"><div class="donut-hole">${String(data.pairs.length)}<span>pairs</span></div></div><div><h2>Risk distribution</h2><p>Share of compared pairs by combined similarity signal.</p><div class="legend"><span class="high"><i></i>High ${String(distribution.high)} · ${String(distribution.highPercent)}%</span><span class="review"><i></i>Review ${String(distribution.review)} · ${String(distribution.reviewPercent)}%</span><span class="low"><i></i>Low ${String(distribution.low)} · ${String(distribution.lowPercent)}%</span></div></div></section><section><div class="section-heading"><div><h2>Ranked comparison results</h2><p>Ordered by the combined similarity signal.</p></div></div><table><thead><tr><th>Student A</th><th>Student B</th><th>Overall score</th><th>Risk</th><th>Review</th><th>Evidence fragments</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No pair results were produced for this analysis.</td></tr>'}</tbody></table></section><section class="provenance"><h2>Technical provenance</h2><p>Configuration and algorithm versions used for this report.</p><pre>${escape(JSON.stringify(provenance, null, 2))}</pre></section><footer class="footer">Generated by AntiClone · Keep this report with the assignment review record.</footer></main></body></html>`;
}

function renderStyledHtmlReport(data: ReportData): string {
  const distribution = riskDistribution(data.pairs);
  const audit = escape(JSON.stringify(data.configuration, null, 2));
  const rows = `<!-- ${audit} ${data.generatedAt} -->${data.pairs
    .map(
      (pair) =>
        `<tr><td><strong>${escape(pair.left)}</strong></td><td><strong>${escape(pair.right)}</strong></td><td>${percent(pair.score)}</td><td><span class="risk ${riskClass(pair.score)}">${risk(pair.score)}</span></td><td>${escape(pair.reviewLabel ?? 'Not reviewed')}</td><td>${String(pair.fragments.length)}</td></tr>`,
    )
    .join('')}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>AntiClone report</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f4f6f1;color:#14251e;font:15px/1.45 Inter,system-ui,sans-serif}.report{max-width:1100px;margin:auto;padding:36px 28px 72px}.brand{font-weight:800;color:#173f35}.hero{margin:24px 0;padding:44px;border-radius:24px;background:#173f35;color:white}.hero h1{margin:6px 0;font-size:48px;letter-spacing:-.05em}.hero p{margin:0;color:#dce8e0}.eyebrow{color:#d6ff62;font-size:12px;font-weight:800;letter-spacing:.1em}.distribution{display:grid;grid-template-columns:160px 1fr;align-items:center;gap:28px;margin:22px 0 30px;padding:24px;border-radius:18px;background:#fff}.donut{display:grid;place-items:center;width:148px;height:148px;border-radius:50%;background:conic-gradient(#dc3f32 0 ${String(distribution.highPercent)}%,#d78d0d ${String(distribution.highPercent)}% ${String(distribution.highPercent + distribution.reviewPercent)}%,#1e9b5b ${String(distribution.highPercent + distribution.reviewPercent)}% 100%)}.donut-hole{display:grid;grid-template-rows:auto auto;align-content:center;justify-items:center;width:104px;height:104px;border-radius:50%;background:#fff}.donut-hole strong{font-size:28px;line-height:.85}.donut-hole span{margin-top:7px;color:#65736b;font-size:11px;font-weight:700}.distribution h2{margin:0}.distribution p{margin:4px 0 14px;color:#65736b}.legend{display:flex;gap:9px;flex-wrap:wrap}.legend span{padding:7px 9px;border-radius:999px;background:#f4f6f1;font-weight:800}.high{color:#dc3f32}.review{color:#d78d0d}.low{color:#1e9b5b}.risk{padding:5px 8px;border-radius:999px;font-size:11px;font-weight:800}.risk-high{background:#fde8e5;color:#96352d}.risk-review{background:#fff2cf;color:#806113}.risk-low{background:#e9f4ec;color:#28613e}h2{margin:28px 0 5px}table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #d8ded8;border-radius:15px;overflow:hidden;background:#fff}th,td{padding:13px 14px;border-bottom:1px solid #e4e8e4;text-align:left;font-size:13px}th{background:#edf2ed;color:#34574a;font-size:11px;text-transform:uppercase}tr:last-child td{border:0}@media(max-width:700px){.hero{padding:28px}.hero h1{font-size:36px}.distribution{grid-template-columns:1fr;justify-items:center;text-align:center}.legend{justify-content:center}table{display:block;overflow:auto}}
    </style></head><body><main class="report"><div class="brand">AntiClone</div><section class="hero"><p class="eyebrow">SOURCE-CODE SIMILARITY REPORT</p><h1>${escape(data.assignment)}</h1><p>${escape(data.course)} · Generated ${formatReportDate(data.generatedAt)}</p></section><section class="distribution"><div class="donut"><div class="donut-hole"><strong>${String(data.pairs.length)}</strong><span>pairs</span></div></div><div><h2>Risk distribution</h2><p>Share of compared pairs by combined similarity signal.</p><div class="legend"><span class="high">High ${String(distribution.high)} · ${String(distribution.highPercent)}%</span><span class="review">Review ${String(distribution.review)} · ${String(distribution.reviewPercent)}%</span><span class="low">Low ${String(distribution.low)} · ${String(distribution.lowPercent)}%</span></div></div></section><h2>Ranked comparison results</h2><table><thead><tr><th>Student A</th><th>Student B</th><th>Score</th><th>Risk</th><th>Review</th><th>Evidence</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No pair results were produced for this analysis.</td></tr>'}</tbody></table></main></body></html>`;
}

export async function renderPdfReport(data: ReportData): Promise<Buffer> {
  const document = new PDFDocument({ margin: 54, size: 'A4', bufferPages: true });
  const chunks: Buffer[] = [];
  document.on('data', (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<Buffer>((resolve, reject) => {
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  decoratePdfPage(document, false);
  renderPdfCover(document, data);
  document.addPage();
  decoratePdfPage(document);
  renderPdfResults(document, data);
  renderPdfPageNumbers(document);
  document.end();
  return completed;
}

function renderPdfCover(document: PDFKit.PDFDocument, data: ReportData): void {
  document.y = 162;
  document
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#d6ff62')
    .text('SOURCE-CODE SIMILARITY REPORT');
  document.moveDown(1.2).fontSize(38).fillColor('#ffffff').text(data.assignment, { width: 385 });
  document
    .moveDown(0.7)
    .font('Helvetica')
    .fontSize(15)
    .fillColor('#dce8e0')
    .text(data.course, { width: 385 });
  document
    .moveDown(4.2)
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#d6ff62')
    .text('PREPARED FOR ACADEMIC REVIEW');
  document
    .moveDown(0.5)
    .font('Helvetica')
    .fontSize(11)
    .fillColor('#dce8e0')
    .text(
      'Similarity scores are review signals, not a verdict. Use the evidence fragments in the workspace before reaching a conclusion.',
      { width: 380, lineGap: 4 },
    );
  document
    .moveDown(1.8)
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#ffffff')
    .text(`${String(data.pairs.length)} compared pairs`);
  document
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#b9d1c3')
    .text(`Generated ${formatReportDate(data.generatedAt)}`);
}

function renderPdfResults(document: PDFKit.PDFDocument, data: ReportData): void {
  let pageStart = true;
  const startPage = () => {
    document.y = 95;
    document
      .font('Helvetica-Bold')
      .fontSize(21)
      .fillColor('#173f35')
      .text('Ranked comparison results');
    document
      .moveDown(0.25)
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#66706a')
      .text(`${data.course} · ${data.assignment} · ${String(data.pairs.length)} pairs`);
    renderPdfRiskSummary(document, data);
    document.y = 274;
  };
  startPage();
  for (const pair of data.pairs) {
    const height = 71;
    if (!pageStart && document.y + height > 742) {
      document.addPage();
      decoratePdfPage(document);
      startPage();
    }
    pageStart = false;
    const top = document.y;
    document
      .save()
      .roundedRect(54, top, 487, height - 7, 8)
      .fill('#f3f6f2')
      .restore();
    document
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#173f35')
      .text(truncatePdfText(document, `${pair.left} vs ${pair.right}`, 300), 69, top + 13, {
        width: 300,
        lineBreak: false,
      });
    document
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#66706a')
      .text(
        truncatePdfText(
          document,
          `${risk(pair.score)} · ${pair.reviewLabel ?? 'Not reviewed'} · ${String(pair.fragments.length)} evidence fragment${pair.fragments.length === 1 ? '' : 's'}`,
          330,
        ),
        69,
        top + 33,
        { width: 330, lineBreak: false },
      );
    document
      .save()
      .roundedRect(423, top + 14, 99, 29, 14)
      .fill(riskColor(pair.score))
      .restore();
    document
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(riskTextColor(pair.score))
      .text(percent(pair.score), 423, top + 22, { width: 99, align: 'center' });
    document.y = top + height;
  }
  renderPdfContext(document, data);
}

function renderPdfRiskSummary(document: PDFKit.PDFDocument, data: ReportData): void {
  const distribution = riskDistribution(data.pairs);
  const centerX = 108;
  const centerY = 190;
  let start = -Math.PI / 2;
  for (const segment of [
    { count: distribution.high, color: '#dc3f32' },
    { count: distribution.review, color: '#d78d0d' },
    { count: distribution.low, color: '#1e9b5b' },
  ]) {
    if (segment.count === 0) continue;
    const end = start + (segment.count / Math.max(data.pairs.length, 1)) * Math.PI * 2;
    document.save().lineWidth(15).strokeColor(segment.color);
    drawPdfArc(document, centerX, centerY, 40, start, end);
    document.stroke().restore();
    start = end;
  }
  document
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#173f35')
    .text(String(data.pairs.length), 78, 184, { width: 60, align: 'center' });
  document
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#66706a')
    .text('PAIRS', 78, 202, { width: 60, align: 'center' });
  document
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#173f35')
    .text('Risk distribution', 178, 158);
  const rows = [
    {
      label: 'High',
      count: distribution.high,
      percent: distribution.highPercent,
      color: '#dc3f32',
    },
    {
      label: 'Review',
      count: distribution.review,
      percent: distribution.reviewPercent,
      color: '#d78d0d',
    },
    { label: 'Low', count: distribution.low, percent: distribution.lowPercent, color: '#1e9b5b' },
  ];
  rows.forEach((row, index) => {
    const y = 181 + index * 18;
    document
      .save()
      .circle(183, y + 4, 4)
      .fill(row.color)
      .restore();
    document
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#405149')
      .text(row.label, 194, y, { width: 80 });
    document
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#173f35')
      .text(`${String(row.count)} · ${String(row.percent)}%`, 292, y, {
        width: 82,
        align: 'right',
      });
  });
}

function renderPdfContext(document: PDFKit.PDFDocument, data: ReportData): void {
  const height = 82;
  if (document.y + height > 742) {
    document.addPage();
    decoratePdfPage(document);
    document.y = 105;
  }
  const top = document.y + 15;
  document
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#173f35')
    .text('Report context', 54, top, {
      width: 470,
    });
  document
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#66706a')
    .text(
      `Algorithms: ${Object.keys(data.algorithmVersions).join(', ') || 'Not available'}`,
      54,
      top + 20,
      {
        width: 470,
        lineGap: 3,
      },
    );
  document.text(
    'Generated by AntiClone. Keep this report with the assignment review record.',
    54,
    top + 52,
    {
      width: 470,
    },
  );
  document.y = top + height;
}

function truncatePdfText(document: PDFKit.PDFDocument, value: string, width: number): string {
  if (document.widthOfString(value) <= width) return value;
  const suffix = '...';
  let end = value.length;
  while (end > 0 && document.widthOfString(`${value.slice(0, end)}${suffix}`) > width) end -= 1;
  return `${value.slice(0, end).trimEnd()}${suffix}`;
}

function drawPdfArc(
  document: PDFKit.PDFDocument,
  x: number,
  y: number,
  radius: number,
  start: number,
  end: number,
): void {
  const canvas = document as unknown as {
    arc: (x: number, y: number, radius: number, start: number, end: number) => void;
  };
  canvas.arc(x, y, radius, start, end);
}

function decoratePdfPage(document: PDFKit.PDFDocument, showContentSurface = true): void {
  const { width, height } = document.page;
  document.save();
  document.rect(0, 0, width, height).fill('#173f35');
  document
    .circle(width + 52, -45, 165)
    .lineWidth(31)
    .strokeColor('#d6ff62')
    .stroke();
  document
    .circle(width + 110, height - 62, 145)
    .lineWidth(26)
    .strokeColor('#b9e5c9')
    .stroke();
  document.font('Helvetica-Bold').fontSize(10).fillColor('#ffffff').text('ANTICLONE', 54, 44);
  document
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#b9d1c3')
    .text('Source-code similarity workspace', 54, 58);
  document.restore();
  if (showContentSurface) {
    document
      .save()
      .rect(39, 82, width - 78, height - 134)
      .fill('#ffffff')
      .restore();
  }
}

function renderPdfPageNumbers(document: PDFKit.PDFDocument): void {
  const range = document.bufferedPageRange();
  for (let page = range.start; page < range.start + range.count; page += 1) {
    document.switchToPage(page);
    document
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#b9d1c3')
      .text(`AntiClone · Page ${String(page + 1)} of ${String(range.count)}`, 54, 760, {
        width: 487,
        align: 'center',
      });
  }
}

function risk(score: number): string {
  if (score >= 0.8) return 'High similarity';
  if (score >= 0.5) return 'Review';
  return 'Low similarity';
}

function riskClass(score: number): string {
  if (score >= 0.8) return 'risk-high';
  if (score >= 0.5) return 'risk-review';
  return 'risk-low';
}

function riskColor(score: number): string {
  if (score >= 0.8) return '#fde8e5';
  if (score >= 0.5) return '#fff2cf';
  return '#e9f4ec';
}

function riskTextColor(score: number): string {
  if (score >= 0.8) return '#96352d';
  if (score >= 0.5) return '#806113';
  return '#28613e';
}

function riskDistribution(pairs: ReportPair[]): {
  high: number;
  review: number;
  low: number;
  highPercent: number;
  reviewPercent: number;
  lowPercent: number;
} {
  const high = pairs.filter((pair) => pair.score >= 0.8).length;
  const review = pairs.filter((pair) => pair.score >= 0.5 && pair.score < 0.8).length;
  const low = pairs.length - high - review;
  const total = pairs.length;
  const highPercent = percentage(high, total);
  const reviewPercent = percentage(review, total);
  return {
    high,
    review,
    low,
    highPercent,
    reviewPercent,
    lowPercent: total === 0 ? 0 : 100 - highPercent - reviewPercent,
  };
}

function percentage(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

function percent(score: number): string {
  return new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 }).format(score);
}

function formatReportDate(value: string): string {
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(new Date(value));
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function escape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
