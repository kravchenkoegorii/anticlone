import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { environmentSchema } from './config/environment.schema.js';
import { HealthModule } from './health/health.module.js';
import { WorkerLifecycleService } from './worker/worker-lifecycle.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: environmentSchema,
    }),
    HealthModule,
  ],
  providers: [WorkerLifecycleService],
})
export class OrchestratorModule {}
