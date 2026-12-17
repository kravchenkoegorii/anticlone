import { Controller, Get, Inject, Version } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';

import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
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
    @Inject(ObjectStorageService)
    private readonly objectStorage: ObjectStorageService,
  ) {}

  @Get('live')
  @Version('1')
  @HealthCheck()
  liveness() {
    return this.health.check([() => this.memory.checkHeap('memory_heap', 256 * 1024 * 1024)]);
  }

  @Get('ready')
  @Version('1')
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
        .check('object_storage')
        .attempt(() => this.objectStorage.ping())
        .withTimeout(2_000),
    ]);
  }
}
