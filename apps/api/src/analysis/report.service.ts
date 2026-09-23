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
        assignment: { select: { name: true } },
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
  const rows = data.pairs
    .map(
      (pair) =>
        `<tr><td>${escape(pair.left)}</td><td>${escape(pair.right)}</td><td>${percent(pair.score)}</td><td>${risk(pair.score)}</td><td>${escape(pair.reviewLabel ?? 'Not reviewed')}</td><td>${String(pair.fragments.length)}</td></tr>`,
    )
    .join('');
  const provenance = {
    runId: data.runId,
    runCreatedAt: data.runCreatedAt,
    reportGeneratedAt: data.generatedAt,
    configuration: data.configuration,
    algorithmVersions: data.algorithmVersions,
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Similarity report</title><style>body{font:15px system-ui,sans-serif;color:#16201c;margin:40px;line-height:1.45}h1{margin-bottom:4px}p{color:#66706a}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{padding:10px;border-bottom:1px solid #d9ddd7;text-align:left}th{color:#31594c}code{font-size:12px}</style></head><body><h1>Similarity report</h1><p>Assignment: <strong>${escape(data.assignment)}</strong><br>Run: <code>${escape(data.runId)}</code><br>Status: ${escape(data.status)}<br>Pairs: ${String(data.pairs.length)}</p><table><thead><tr><th>Student A</th><th>Student B</th><th>Overall score</th><th>Risk</th><th>Review</th><th>Evidence fragments</th></tr></thead><tbody>${rows}</tbody></table><h2>Provenance</h2><pre>${escape(JSON.stringify(provenance, null, 2))}</pre></body></html>`;
}

export async function renderPdfReport(data: ReportData): Promise<Buffer> {
  const document = new PDFDocument({ margin: 48, size: 'A4' });
  const chunks: Buffer[] = [];
  document.on('data', (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<Buffer>((resolve, reject) => {
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  document.fontSize(22).fillColor('#173f35').text('Similarity report');
  document.moveDown(0.4).fontSize(11).fillColor('#16201c').text(`Assignment: ${data.assignment}`);
  document.text(`Run: ${data.runId}`);
  document.text(`Run created: ${data.runCreatedAt}`);
  document.text(`Report generated: ${data.generatedAt}`);
  document.text(`Status: ${data.status} - Pairs: ${String(data.pairs.length)}`);
  document.moveDown().fontSize(14).fillColor('#173f35').text('Highest-scoring pairs');
  document.moveDown(0.4).fontSize(10).fillColor('#16201c');
  for (const pair of data.pairs.slice(0, 30)) {
    document.text(
      `${pair.left} vs ${pair.right} - ${percent(pair.score)} - ${risk(pair.score)} - ${pair.reviewLabel ?? 'Not reviewed'} - ${String(pair.fragments.length)} evidence fragment(s)`,
    );
  }
  document
    .moveDown()
    .fontSize(9)
    .fillColor('#66706a')
    .text(`Algorithm versions: ${JSON.stringify(data.algorithmVersions)}`)
    .moveDown(0.4)
    .text('Generated by Antiplagitarism. Scores are review signals, not a verdict.');
  document.end();
  return completed;
}

function risk(score: number): string {
  if (score >= 0.8) return 'High similarity';
  if (score >= 0.5) return 'Review';
  return 'Low similarity';
}

function percent(score: number): string {
  return new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 }).format(score);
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
