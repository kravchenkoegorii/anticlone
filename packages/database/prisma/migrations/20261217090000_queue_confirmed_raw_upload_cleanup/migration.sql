ALTER TABLE "UploadSession" ADD COLUMN "rawCleanupRequestedAt" TIMESTAMP(3);

CREATE INDEX "UploadSession_rawCleanupRequestedAt_idx" ON "UploadSession"("rawCleanupRequestedAt");
