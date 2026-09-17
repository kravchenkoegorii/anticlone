import { Global, Module } from '@nestjs/common';

import { AnalyzerHealthService } from './analyzer-health.service.js';
import { PrismaModule } from './prisma.module.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [RedisService, AnalyzerHealthService],
  exports: [PrismaModule, RedisService, AnalyzerHealthService],
})
export class InfrastructureModule {}
