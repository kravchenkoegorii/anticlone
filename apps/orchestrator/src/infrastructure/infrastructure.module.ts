import { Global, Module } from '@nestjs/common';

import { AnalyzerHealthService } from './analyzer-health.service.js';
import { ArtifactStorageService } from './artifact-storage.service.js';
import { PrismaModule } from './prisma.module.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [RedisService, AnalyzerHealthService, ArtifactStorageService],
  exports: [PrismaModule, RedisService, AnalyzerHealthService, ArtifactStorageService],
})
export class InfrastructureModule {}
