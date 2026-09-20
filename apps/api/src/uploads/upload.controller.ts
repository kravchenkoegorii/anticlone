import {
  Body,
  Controller,
  Delete,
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
import { CompleteUploadDto, CreateUploadDto, PresignPartsDto } from './upload.dto.js';
import { UploadService } from './upload.service.js';

function userId(request: AuthenticatedRequest): string {
  if (request.user === undefined)
    throw new Error('AccessGuard did not attach an authenticated user.');
  return request.user.id;
}

@Controller()
@UseGuards(AccessGuard)
export class UploadController {
  constructor(@Inject(UploadService) private readonly uploads: UploadService) {}

  @Post('assignments/:assignmentId/uploads')
  @UseGuards(CsrfGuard)
  create(
    @Req() request: AuthenticatedRequest,
    @Param('assignmentId') assignmentId: string,
    @Body() dto: CreateUploadDto,
  ) {
    return this.uploads.create(userId(request), assignmentId, dto, request.requestId);
  }

  @Get('uploads/:uploadSessionId')
  get(@Req() request: AuthenticatedRequest, @Param('uploadSessionId') uploadSessionId: string) {
    return this.uploads.get(userId(request), uploadSessionId);
  }

  @Post('uploads/:uploadSessionId/parts/presign')
  @UseGuards(CsrfGuard)
  presign(
    @Req() request: AuthenticatedRequest,
    @Param('uploadSessionId') uploadSessionId: string,
    @Body() dto: PresignPartsDto,
  ) {
    return this.uploads.presign(userId(request), uploadSessionId, dto);
  }

  @Post('uploads/:uploadSessionId/complete')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  complete(
    @Req() request: AuthenticatedRequest,
    @Param('uploadSessionId') uploadSessionId: string,
    @Body() dto: CompleteUploadDto,
  ) {
    return this.uploads.complete(userId(request), uploadSessionId, dto, request.requestId);
  }

  @Delete('uploads/:uploadSessionId')
  @UseGuards(CsrfGuard)
  cancel(@Req() request: AuthenticatedRequest, @Param('uploadSessionId') uploadSessionId: string) {
    return this.uploads.cancel(userId(request), uploadSessionId, request.requestId);
  }
}
