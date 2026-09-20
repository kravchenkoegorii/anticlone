import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { AccessGuard, CsrfGuard } from '../auth/auth.guards.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { ConfirmIngestionDto, StartIngestionDto } from './ingestion.dto.js';
import { IngestionService } from './ingestion.service.js';

function userId(request: AuthenticatedRequest): string {
  if (request.user === undefined)
    throw new Error('AccessGuard did not attach an authenticated user.');
  return request.user.id;
}

@Controller()
@UseGuards(AccessGuard)
export class IngestionController {
  constructor(@Inject(IngestionService) private readonly ingestion: IngestionService) {}

  @Post('uploads/:uploadSessionId/ingest')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  start(
    @Req() request: AuthenticatedRequest,
    @Param('uploadSessionId') uploadSessionId: string,
    @Body() dto: StartIngestionDto,
  ) {
    return this.ingestion.start(userId(request), uploadSessionId, dto, request.requestId);
  }

  @Get('ingestion-manifests/:manifestId')
  get(@Req() request: AuthenticatedRequest, @Param('manifestId') manifestId: string) {
    return this.ingestion.get(userId(request), manifestId);
  }

  @Post('ingestion-manifests/:manifestId/confirm')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  confirm(
    @Req() request: AuthenticatedRequest,
    @Param('manifestId') manifestId: string,
    @Body() dto: ConfirmIngestionDto,
  ) {
    return this.ingestion.confirm(userId(request), manifestId, dto, request.requestId);
  }
}
