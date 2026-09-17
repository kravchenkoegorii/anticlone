-- CreateEnum
CREATE TYPE "IngestionStatus" AS ENUM ('PENDING', 'SCANNING', 'EXTRACTING', 'INDEXING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReviewLabel" AS ENUM ('NEEDS_REVIEW', 'ACCEPTABLE', 'SUSPICIOUS', 'CONFIRMED');

-- AlterTable
ALTER TABLE "AlgorithmJob" ADD COLUMN     "maxAttempts" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "normalizationVersion" TEXT,
ADD COLUMN     "parserVersion" TEXT,
ADD COLUMN     "requestId" UUID NOT NULL;

-- AlterTable
ALTER TABLE "AnalysisRun" ADD COLUMN     "retryOfRunId" UUID;

-- CreateTable
CREATE TABLE "RefreshSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "ipHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseCode" INTEGER,
    "responseBody" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadPart" (
    "id" UUID NOT NULL,
    "uploadSessionId" UUID NOT NULL,
    "partNumber" INTEGER NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "checksum" TEXT NOT NULL,
    "storageEtag" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadPart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestionManifest" (
    "id" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "uploadSessionId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "status" "IngestionStatus" NOT NULL DEFAULT 'PENDING',
    "archiveChecksum" TEXT NOT NULL,
    "manifestChecksum" TEXT,
    "acceptedFiles" INTEGER NOT NULL DEFAULT 0,
    "excludedFiles" INTEGER NOT NULL DEFAULT 0,
    "totalBytes" BIGINT NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IngestionManifest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExcludedFile" (
    "id" UUID NOT NULL,
    "ingestionManifestId" UUID NOT NULL,
    "relativePath" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "sizeBytes" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExcludedFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionAuthor" (
    "id" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "externalKey" TEXT,
    "displayName" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubmissionAuthor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisAlgorithmConfig" (
    "id" UUID NOT NULL,
    "analysisRunId" UUID NOT NULL,
    "algorithm" TEXT NOT NULL,
    "algorithmVersion" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisAlgorithmConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisRunEvent" (
    "id" UUID NOT NULL,
    "analysisRunId" UUID NOT NULL,
    "sequence" BIGINT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisRunEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlgorithmScore" (
    "id" UUID NOT NULL,
    "comparisonResultId" UUID NOT NULL,
    "algorithm" TEXT NOT NULL,
    "algorithmVersion" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlgorithmScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewDecision" (
    "id" UUID NOT NULL,
    "comparisonResultId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "label" "ReviewLabel" NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "actorUserId" UUID,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "requestId" UUID,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefreshSession_tokenHash_key" ON "RefreshSession"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshSession_replacedById_key" ON "RefreshSession"("replacedById");

-- CreateIndex
CREATE INDEX "RefreshSession_userId_expiresAt_idx" ON "RefreshSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_userId_operation_scopeId_key_key" ON "IdempotencyRecord"("userId", "operation", "scopeId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "UploadPart_uploadSessionId_partNumber_key" ON "UploadPart"("uploadSessionId", "partNumber");

-- CreateIndex
CREATE INDEX "IngestionManifest_assignmentId_createdAt_idx" ON "IngestionManifest"("assignmentId", "createdAt");

-- CreateIndex
CREATE INDEX "IngestionManifest_status_createdAt_idx" ON "IngestionManifest"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IngestionManifest_uploadSessionId_attempt_key" ON "IngestionManifest"("uploadSessionId", "attempt");

-- CreateIndex
CREATE INDEX "ExcludedFile_ingestionManifestId_reasonCode_idx" ON "ExcludedFile"("ingestionManifestId", "reasonCode");

-- CreateIndex
CREATE UNIQUE INDEX "SubmissionAuthor_submissionId_key" ON "SubmissionAuthor"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisAlgorithmConfig_analysisRunId_algorithm_key" ON "AnalysisAlgorithmConfig"("analysisRunId", "algorithm");

-- CreateIndex
CREATE INDEX "AnalysisRunEvent_analysisRunId_occurredAt_idx" ON "AnalysisRunEvent"("analysisRunId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisRunEvent_analysisRunId_sequence_key" ON "AnalysisRunEvent"("analysisRunId", "sequence");

-- CreateIndex
CREATE INDEX "AlgorithmScore_algorithm_score_idx" ON "AlgorithmScore"("algorithm", "score");

-- CreateIndex
CREATE UNIQUE INDEX "AlgorithmScore_comparisonResultId_algorithm_key" ON "AlgorithmScore"("comparisonResultId", "algorithm");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewDecision_comparisonResultId_key" ON "ReviewDecision"("comparisonResultId");

-- CreateIndex
CREATE INDEX "ReviewDecision_reviewerId_createdAt_idx" ON "ReviewDecision"("reviewerId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_actorUserId_createdAt_idx" ON "AuditEvent"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_resourceType_resourceId_createdAt_idx" ON "AuditEvent"("resourceType", "resourceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AlgorithmJob_requestId_key" ON "AlgorithmJob"("requestId");

-- CreateIndex
CREATE INDEX "AnalysisRun_retryOfRunId_idx" ON "AnalysisRun"("retryOfRunId");

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IdempotencyRecord" ADD CONSTRAINT "IdempotencyRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadPart" ADD CONSTRAINT "UploadPart_uploadSessionId_fkey" FOREIGN KEY ("uploadSessionId") REFERENCES "UploadSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestionManifest" ADD CONSTRAINT "IngestionManifest_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestionManifest" ADD CONSTRAINT "IngestionManifest_uploadSessionId_fkey" FOREIGN KEY ("uploadSessionId") REFERENCES "UploadSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExcludedFile" ADD CONSTRAINT "ExcludedFile_ingestionManifestId_fkey" FOREIGN KEY ("ingestionManifestId") REFERENCES "IngestionManifest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionAuthor" ADD CONSTRAINT "SubmissionAuthor_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisRun" ADD CONSTRAINT "AnalysisRun_retryOfRunId_fkey" FOREIGN KEY ("retryOfRunId") REFERENCES "AnalysisRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisAlgorithmConfig" ADD CONSTRAINT "AnalysisAlgorithmConfig_analysisRunId_fkey" FOREIGN KEY ("analysisRunId") REFERENCES "AnalysisRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisRunEvent" ADD CONSTRAINT "AnalysisRunEvent_analysisRunId_fkey" FOREIGN KEY ("analysisRunId") REFERENCES "AnalysisRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlgorithmScore" ADD CONSTRAINT "AlgorithmScore_comparisonResultId_fkey" FOREIGN KEY ("comparisonResultId") REFERENCES "ComparisonResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewDecision" ADD CONSTRAINT "ReviewDecision_comparisonResultId_fkey" FOREIGN KEY ("comparisonResultId") REFERENCES "ComparisonResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
