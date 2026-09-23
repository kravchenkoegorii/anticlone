import { CourseRole } from '@antiplagiarism/database';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';

import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import type {
  CreateAssignmentDto,
  CreateCourseDto,
  UpdateAssignmentDto,
  UpdateCourseDto,
} from './course.dto.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class CourseService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ObjectStorageService) private readonly storage?: ObjectStorageService,
  ) {}

  async createCourse(userId: string, dto: CreateCourseDto, requestId?: string) {
    return this.prisma.client.$transaction(async (transaction) => {
      const course = await transaction.course.create({
        data: {
          ownerId: userId,
          name: dto.name.trim(),
          description: this.optionalText(dto.description),
          members: { create: { userId, role: CourseRole.OWNER } },
        },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'course.create', 'Course', course.id, requestId),
      });
      return course;
    });
  }

  listCourses(userId: string) {
    return this.prisma.client.course.findMany({
      where: { members: { some: { userId } } },
      include: { _count: { select: { assignments: true, members: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getCourse(userId: string, courseId: string) {
    await this.requireMember(userId, courseId);
    const course = await this.prisma.client.course.findUniqueOrThrow({
      where: { id: courseId },
      include: {
        assignments: {
          orderBy: { createdAt: 'desc' },
          include: {
            _count: { select: { submissions: true } },
            ingestionManifests: {
              orderBy: { updatedAt: 'desc' },
              take: 1,
              select: { status: true },
            },
            analysisRuns: {
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                id: true,
                status: true,
                progress: true,
                createdAt: true,
                completedAt: true,
              },
            },
          },
        },
      },
    });
    return {
      ...course,
      assignments: course.assignments.map(
        ({ _count, ingestionManifests, analysisRuns, ...assignment }) => ({
          ...assignment,
          submissionCount: _count.submissions,
          ingestionStatus: ingestionManifests[0]?.status ?? null,
          latestAnalysis: analysisRuns[0] ?? null,
          recentAnalyses: analysisRuns,
        }),
      ),
    };
  }

  async updateCourse(userId: string, courseId: string, dto: UpdateCourseDto, requestId?: string) {
    await this.requireRole(userId, courseId, [CourseRole.OWNER]);
    return this.prisma.client.$transaction(async (transaction) => {
      const course = await transaction.course.update({
        where: { id: courseId },
        data: {
          ...(dto.name === undefined ? {} : { name: dto.name.trim() }),
          ...(dto.description === undefined
            ? {}
            : { description: this.optionalText(dto.description) }),
        },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'course.update', 'Course', course.id, requestId),
      });
      return course;
    });
  }

  private optionalText(value: string | undefined): string | null {
    const normalized = value?.trim();
    return normalized === undefined || normalized === '' ? null : normalized;
  }

  async deleteCourse(userId: string, courseId: string, requestId?: string): Promise<void> {
    await this.requireRole(userId, courseId, [CourseRole.OWNER]);
    await this.prisma.client.$transaction(async (transaction) => {
      await transaction.course.delete({ where: { id: courseId } });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'course.delete', 'Course', courseId, requestId),
      });
    });
  }

  async createAssignment(
    userId: string,
    courseId: string,
    dto: CreateAssignmentDto,
    requestId?: string,
  ) {
    await this.requireRole(userId, courseId, [CourseRole.OWNER, CourseRole.INSTRUCTOR]);
    return this.prisma.client.$transaction(async (transaction) => {
      const assignment = await transaction.assignment.create({
        data: {
          courseId,
          name: dto.name.trim(),
          language: dto.language,
          rawRetentionDays: dto.rawRetentionDays ?? 7,
        },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'assignment.create', 'Assignment', assignment.id, requestId),
      });
      return assignment;
    });
  }

  async listAssignments(userId: string, courseId: string) {
    await this.requireMember(userId, courseId);
    return this.prisma.client.assignment.findMany({
      where: { courseId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAssignment(userId: string, assignmentId: string) {
    const assignment = await this.findAssignment(assignmentId);
    await this.requireMember(userId, assignment.courseId);
    return assignment;
  }

  async updateAssignment(
    userId: string,
    assignmentId: string,
    dto: UpdateAssignmentDto,
    requestId?: string,
  ) {
    const current = await this.findAssignment(assignmentId);
    await this.requireRole(userId, current.courseId, [CourseRole.OWNER, CourseRole.INSTRUCTOR]);
    return this.prisma.client.$transaction(async (transaction) => {
      const assignment = await transaction.assignment.update({
        where: { id: assignmentId },
        data: {
          ...(dto.name === undefined ? {} : { name: dto.name.trim() }),
          ...(dto.language === undefined ? {} : { language: dto.language }),
          ...(dto.rawRetentionDays === undefined ? {} : { rawRetentionDays: dto.rawRetentionDays }),
        },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'assignment.update', 'Assignment', assignment.id, requestId),
      });
      return assignment;
    });
  }

  async deleteAssignment(userId: string, assignmentId: string, requestId?: string): Promise<void> {
    const assignment = await this.findAssignment(assignmentId);
    await this.requireRole(userId, assignment.courseId, [CourseRole.OWNER, CourseRole.INSTRUCTOR]);
    const resources = await this.assignmentObjects(assignmentId);
    await this.prisma.client.$transaction(async (transaction) => {
      await transaction.assignment.delete({ where: { id: assignmentId } });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'assignment.delete', 'Assignment', assignmentId, requestId),
      });
    });
    await this.deleteAssignmentObjects(resources);
  }

  private async findAssignment(assignmentId: string) {
    const assignment = await this.prisma.client.assignment.findUnique({
      where: { id: assignmentId },
    });
    if (assignment === null) {
      throw new NotFoundException('Assignment was not found.');
    }
    return assignment;
  }

  private async assignmentObjects(assignmentId: string) {
    const assignment = await this.prisma.client.assignment.findUnique({
      where: { id: assignmentId },
      select: {
        uploadSessions: { select: { archiveObjectKey: true } },
        submissions: { select: { sourceBundleKey: true } },
        analysisRuns: {
          select: {
            jobs: { select: { resultObjectKey: true } },
            reports: { select: { objectKey: true } },
          },
        },
      },
    });
    if (assignment === null) throw new NotFoundException('Assignment was not found.');
    return assignment;
  }

  private async deleteAssignmentObjects(
    resources: Awaited<ReturnType<CourseService['assignmentObjects']>>,
  ) {
    const storage = this.storage;
    if (storage === undefined) throw new Error('Object storage is unavailable.');
    const rawUploads = resources.uploadSessions.flatMap((item) =>
      item.archiveObjectKey === null ? [] : [item.archiveObjectKey],
    );
    const sourceBundles = resources.submissions.flatMap((item) =>
      item.sourceBundleKey === null ? [] : [item.sourceBundleKey],
    );
    const artifacts = resources.analysisRuns.flatMap((run) =>
      run.jobs.flatMap((job) => (job.resultObjectKey === null ? [] : [job.resultObjectKey])),
    );
    const reports = resources.analysisRuns.flatMap((run) =>
      run.reports.map((report) => report.objectKey),
    );
    await Promise.all([
      ...rawUploads.map((key) => storage.deleteRawUpload(key)),
      ...sourceBundles.map((key) => storage.deleteSourceBundle(key)),
      ...artifacts.map((key) => storage.deleteAnalysisArtifact(key)),
      ...reports.map((key) => storage.deleteReport(key)),
    ]);
  }

  private async requireMember(userId: string, courseId: string) {
    const member = await this.prisma.client.courseMember.findUnique({
      where: { courseId_userId: { courseId, userId } },
    });
    if (member === null) {
      throw new NotFoundException('Course was not found.');
    }
    return member;
  }

  private async requireRole(userId: string, courseId: string, roles: CourseRole[]) {
    const member = await this.requireMember(userId, courseId);
    if (!roles.includes(member.role)) {
      throw new ForbiddenException('You do not have permission to modify this resource.');
    }
    return member;
  }

  private audit(
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    requestId?: string,
  ) {
    return {
      actorUserId,
      action,
      resourceType,
      resourceId,
      requestId: requestId !== undefined && uuidPattern.test(requestId) ? requestId : null,
    };
  }
}
