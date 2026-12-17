import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { CourseController } from './course.controller.js';
import { CourseService } from './course.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CourseController],
  providers: [CourseService],
})
export class CourseModule {}
