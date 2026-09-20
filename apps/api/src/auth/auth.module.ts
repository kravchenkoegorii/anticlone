import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller.js';
import { AccessGuard, CsrfGuard } from './auth.guards.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, AccessGuard, CsrfGuard],
  exports: [AuthService, AccessGuard, CsrfGuard],
})
export class AuthModule {}
