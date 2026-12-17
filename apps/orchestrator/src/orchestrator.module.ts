import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { environmentSchema } from './config/environment.schema.js';
import { HealthModule } from './health/health.module.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { WorkerLifecycleService } from './worker/worker-lifecycle.service.js';
import { AnalysisWorkerService } from './worker/analysis-worker.service.js';
import { AnalyzerClientService } from './worker/analyzer-client.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: environmentSchema,
    }),
    InfrastructureModule,
    HealthModule,
  ],
  providers: [WorkerLifecycleService, AnalyzerClientService, AnalysisWorkerService],
})
export class OrchestratorModule {}
