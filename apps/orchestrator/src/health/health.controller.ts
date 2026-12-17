import { Controller, Get, Inject } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';

import { AnalyzerHealthService } from '../infrastructure/analyzer-health.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { RedisService } from '../infrastructure/redis.service.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(HealthCheckService)
    private readonly health: HealthCheckService,
    @Inject(HealthIndicatorService)
    private readonly indicators: HealthIndicatorService,
    @Inject(MemoryHealthIndicator)
    private readonly memory: MemoryHealthIndicator,
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(RedisService)
    private readonly redis: RedisService,
    @Inject(AnalyzerHealthService)
    private readonly analyzer: AnalyzerHealthService,
  ) {}

  @Get('live')
  @HealthCheck()
  liveness() {
    return this.health.check([() => this.memory.checkHeap('memory_heap', 256 * 1024 * 1024)]);
  }

  @Get('ready')
  @HealthCheck()
  readiness() {
    return this.health.check([
      this.indicators
        .check('database')
        .attempt(() => this.prisma.ping())
        .withTimeout(2_000),
      this.indicators
        .check('redis')
        .attempt(() => this.redis.ping())
        .withTimeout(2_000),
      this.indicators
        .check('analyzer')
        .attempt(() => this.analyzer.ping())
        .withTimeout(2_000),
    ]);
  }
}
