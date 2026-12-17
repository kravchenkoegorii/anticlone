import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { AccessGuard, CsrfGuard } from '../auth/auth.guards.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import {
  CreateAssignmentDto,
  CreateCourseDto,
  UpdateAssignmentDto,
  UpdateCourseDto,
} from './course.dto.js';
import { CourseService } from './course.service.js';

function userId(request: AuthenticatedRequest): string {
  if (request.user === undefined) {
    throw new Error('AccessGuard did not attach an authenticated user.');
  }
  return request.user.id;
}

@Controller()
@UseGuards(AccessGuard)
export class CourseController {
  constructor(@Inject(CourseService) private readonly courses: CourseService) {}

  @Get('courses')
  list(@Req() request: AuthenticatedRequest) {
    return this.courses.listCourses(userId(request));
  }

  @Post('courses')
  @UseGuards(CsrfGuard)
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateCourseDto) {
    return this.courses.createCourse(userId(request), dto, request.requestId);
  }

  @Get('courses/:courseId')
  get(@Req() request: AuthenticatedRequest, @Param('courseId') courseId: string) {
    return this.courses.getCourse(userId(request), courseId);
  }

  @Patch('courses/:courseId')
  @UseGuards(CsrfGuard)
  update(
    @Req() request: AuthenticatedRequest,
    @Param('courseId') courseId: string,
    @Body() dto: UpdateCourseDto,
  ) {
    return this.courses.updateCourse(userId(request), courseId, dto, request.requestId);
  }

  @Delete('courses/:courseId')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  delete(@Req() request: AuthenticatedRequest, @Param('courseId') courseId: string) {
    return this.courses.deleteCourse(userId(request), courseId, request.requestId);
  }

  @Get('courses/:courseId/assignments')
  listAssignments(@Req() request: AuthenticatedRequest, @Param('courseId') courseId: string) {
    return this.courses.listAssignments(userId(request), courseId);
  }

  @Post('courses/:courseId/assignments')
  @UseGuards(CsrfGuard)
  createAssignment(
    @Req() request: AuthenticatedRequest,
    @Param('courseId') courseId: string,
    @Body() dto: CreateAssignmentDto,
  ) {
    return this.courses.createAssignment(userId(request), courseId, dto, request.requestId);
  }

  @Get('assignments/:assignmentId')
  getAssignment(@Req() request: AuthenticatedRequest, @Param('assignmentId') assignmentId: string) {
    return this.courses.getAssignment(userId(request), assignmentId);
  }

  @Patch('assignments/:assignmentId')
  @UseGuards(CsrfGuard)
  updateAssignment(
    @Req() request: AuthenticatedRequest,
    @Param('assignmentId') assignmentId: string,
    @Body() dto: UpdateAssignmentDto,
  ) {
    return this.courses.updateAssignment(userId(request), assignmentId, dto, request.requestId);
  }

  @Delete('assignments/:assignmentId')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  deleteAssignment(
    @Req() request: AuthenticatedRequest,
    @Param('assignmentId') assignmentId: string,
  ) {
    return this.courses.deleteAssignment(userId(request), assignmentId, request.requestId);
  }
}
