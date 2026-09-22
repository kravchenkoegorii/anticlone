import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CourseRole } from '@antiplagiarism/database';

import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';

@Injectable()
export class ComparisonSourceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ObjectStorageService) private readonly storage: ObjectStorageService,
  ) {}

  async get(userId: string, resultId: string) {
    const result = await this.prisma.client.comparisonResult.findFirst({
      where: {
        id: resultId,
        run: {
          assignment: {
            course: {
              members: {
                some: {
                  userId,
                  role: { in: [CourseRole.OWNER, CourseRole.INSTRUCTOR, CourseRole.REVIEWER] },
                },
              },
            },
          },
        },
      },
      include: {
        leftSubmission: { select: { studentName: true, sourceBundleKey: true } },
        rightSubmission: { select: { studentName: true, sourceBundleKey: true } },
      },
    });
    if (result === null) {
      throw new NotFoundException('Comparison source is not available.');
    }
    const leftKey = result.leftSubmission.sourceBundleKey;
    const rightKey = result.rightSubmission.sourceBundleKey;
    if (leftKey === null || rightKey === null)
      throw new NotFoundException('Comparison source is not available.');
    const [left, right] = await Promise.all([
      this.storage.readSourceBundle(leftKey),
      this.storage.readSourceBundle(rightKey),
    ]);
    return {
      left: { studentName: result.leftSubmission.studentName, files: left.files },
      right: { studentName: result.rightSubmission.studentName, files: right.files },
    };
  }
}
