ALTER TABLE "AnalysisRun"
ADD COLUMN "nextEventSequence" BIGINT NOT NULL DEFAULT 1;

ALTER TABLE "AlgorithmJob"
ADD COLUMN "progress" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "workerId" TEXT,
ADD COLUMN "durationMs" INTEGER,
ADD COLUMN "resultObjectKey" TEXT,
ADD COLUMN "resultChecksum" TEXT,
ADD COLUMN "resultSizeBytes" BIGINT;
