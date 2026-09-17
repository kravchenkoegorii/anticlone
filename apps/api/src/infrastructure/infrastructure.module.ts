import { Global, Module } from '@nestjs/common';

import { ObjectStorageService } from './object-storage.service.js';
import { PrismaModule } from './prisma.module.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [RedisService, ObjectStorageService],
  exports: [PrismaModule, RedisService, ObjectStorageService],
})
export class InfrastructureModule {}
