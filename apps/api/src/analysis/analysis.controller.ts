import type { ServerResponse } from 'node:http';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { AccessGuard, CsrfGuard } from '../auth/auth.guards.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { CreateAnalysisRunDto, RetryAnalysisRunDto, UpdateReviewDto } from './analysis.dto.js';
import { AnalysisService } from './analysis.service.js';
import { ComparisonSourceService } from './comparison-source.service.js';
import { ReportService } from './report.service.js';

function userId(request: AuthenticatedRequest): string {
  if (request.user === undefined)
    throw new Error('AccessGuard did not attach an authenticated user.');
  return request.user.id;
}

@Controller()
@UseGuards(AccessGuard)
export class AnalysisController {
  constructor(
    @Inject(AnalysisService) private readonly analysis: AnalysisService,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(ComparisonSourceService) private readonly sources: ComparisonSourceService,
  ) {}

  @Get('overview')
  overview(@Req() request: AuthenticatedRequest) {
    return this.analysis.overview(userId(request));
  }

  @Get('analysis-runs/:runId/export/:format')
  async export(
    @Req() request: AuthenticatedRequest,
    @Res() response: ServerResponse,
    @Param('runId') runId: string,
    @Param('format') format: string,
  ): Promise<void> {
    if (format !== 'csv' && format !== 'html' && format !== 'pdf') {
      response.statusCode = 404;
      response.end();
      return;
    }
    const generated = await this.reports.generate(userId(request), runId, format);
    response.statusCode = 200;
    response.setHeader('Content-Type', generated.contentType);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="analysis-${generated.filename}"`,
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.end(generated.body);
  }

  @Post('assignments/:assignmentId/analysis-runs')
  @HttpCode(202)
  @UseGuards(CsrfGuard)
  @Throttle({
    default: { limit: () => Number(process.env.ANALYSIS_RUNS_PER_HOUR ?? 10), ttl: 3_600_000 },
  })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('assignmentId') assignmentId: string,
    @Body() dto: CreateAnalysisRunDto,
  ) {
    return this.analysis.create(userId(request), assignmentId, dto);
  }

  @Get('analysis-runs/:runId')
  get(@Req() request: AuthenticatedRequest, @Param('runId') runId: string) {
    return this.analysis.get(userId(request), runId);
  }

  @Patch('comparison-results/:resultId/review')
  @UseGuards(CsrfGuard)
  review(
    @Req() request: AuthenticatedRequest,
    @Param('resultId') resultId: string,
    @Body() dto: UpdateReviewDto,
  ) {
    return this.analysis.updateReview(userId(request), resultId, dto);
  }

  @Delete('analysis-runs/:runId')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  async delete(@Req() request: AuthenticatedRequest, @Param('runId') runId: string): Promise<void> {
    await this.analysis.delete(userId(request), runId);
  }

  @Get('comparison-results/:resultId/source')
  source(@Req() request: AuthenticatedRequest, @Param('resultId') resultId: string) {
    return this.sources.get(userId(request), resultId);
  }

  @Post('analysis-runs/:runId/cancel')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  cancel(@Req() request: AuthenticatedRequest, @Param('runId') runId: string) {
    return this.analysis.cancel(userId(request), runId);
  }

  @Post('analysis-runs/:runId/retry')
  @HttpCode(202)
  @UseGuards(CsrfGuard)
  retry(
    @Req() request: AuthenticatedRequest,
    @Param('runId') runId: string,
    @Body() dto: RetryAnalysisRunDto,
  ) {
    return this.analysis.retry(userId(request), runId, dto.reason);
  }

  @Get('analysis-runs/:runId/events')
  @Header('Cache-Control', 'no-cache, no-transform')
  async stream(
    @Req() request: AuthenticatedRequest,
    @Res() response: ServerResponse,
    @Param('runId') runId: string,
  ): Promise<void> {
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    const rawLastId = request.headers['last-event-id'];
    const lastIdText = Array.isArray(rawLastId) ? (rawLastId[0] ?? '0') : (rawLastId ?? '0');
    const parsedLastId = /^\d+$/.test(lastIdText) ? BigInt(lastIdText) : 0n;
    let cursor = parsedLastId;
    if (cursor === 0n) {
      const snapshot = await this.analysis.get(userId(request), runId);
      this.write(response, 'snapshot', undefined, snapshot);
    }

    let heartbeatAt = Date.now();
    while (!response.closed && !response.destroyed) {
      const events = await this.analysis.events(userId(request), runId, cursor);
      for (const event of events) {
        this.write(response, event.event, event.id, event.data);
        cursor = BigInt(event.id);
      }
      if (Date.now() - heartbeatAt >= 15_000) {
        response.write(': heartbeat\n\n');
        heartbeatAt = Date.now();
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }

  private write(
    response: ServerResponse,
    event: string,
    id: string | undefined,
    data: unknown,
  ): void {
    if (id !== undefined) response.write(`id: ${id}\n`);
    response.write(`event: ${event}\n`);
    response.write(`data: ${JSON.stringify(data)}\n\n`);
  }
}
