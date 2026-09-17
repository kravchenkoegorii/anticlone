import { Controller, Get, Version } from '@nestjs/common';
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
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly memory: MemoryHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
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
