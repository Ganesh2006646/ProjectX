CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "ContributionEvent"
ADD COLUMN "astScore" DOUBLE PRECISION,
ADD COLUMN "astBreakdown" JSONB,
ADD COLUMN "anomalyFlags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "ReadmeEmbedding" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "embedding" vector(384) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReadmeEmbedding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SimilarityReport" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "teamAId" TEXT NOT NULL,
    "teamBId" TEXT NOT NULL,
    "readmeScore" DOUBLE PRECISION NOT NULL,
    "winnowingScore" DOUBLE PRECISION NOT NULL,
    "matchedFingerprints" INTEGER NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SimilarityReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReadmeEmbedding_teamId_key" ON "ReadmeEmbedding"("teamId");
CREATE INDEX "ReadmeEmbedding_courseId_idx" ON "ReadmeEmbedding"("courseId");
CREATE UNIQUE INDEX "SimilarityReport_courseId_teamAId_teamBId_key"
ON "SimilarityReport"("courseId", "teamAId", "teamBId");
CREATE INDEX "SimilarityReport_courseId_createdAt_idx"
ON "SimilarityReport"("courseId", "createdAt");

ALTER TABLE "ReadmeEmbedding"
ADD CONSTRAINT "ReadmeEmbedding_teamId_fkey"
FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReadmeEmbedding"
ADD CONSTRAINT "ReadmeEmbedding_courseId_fkey"
FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SimilarityReport"
ADD CONSTRAINT "SimilarityReport_courseId_fkey"
FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SimilarityReport"
ADD CONSTRAINT "SimilarityReport_teamAId_fkey"
FOREIGN KEY ("teamAId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SimilarityReport"
ADD CONSTRAINT "SimilarityReport_teamBId_fkey"
FOREIGN KEY ("teamBId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
