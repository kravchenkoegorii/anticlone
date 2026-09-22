import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthModule } from '../auth/auth.module.js';
import { AnalysisController } from './analysis.controller.js';
import { ComparisonSourceService } from './comparison-source.service.js';
import { ANALYSIS_QUEUE, createAnalysisQueue } from './analysis.queue.js';
import { AnalysisService } from './analysis.service.js';
import { ReportService } from './report.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AnalysisController],
  providers: [
    AnalysisService,
    ComparisonSourceService,
    ReportService,
    {
      provide: ANALYSIS_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createAnalysisQueue(
          config.getOrThrow<string>('REDIS_URL'),
          config.getOrThrow<string>('ANALYSIS_QUEUE_NAME'),
        ),
    },
  ],
})
export class AnalysisModule {}
