ALTER TYPE "Role" ADD VALUE 'INSTRUCTOR';

ALTER TABLE "Team"
  ADD COLUMN "isPublishedToShowcase" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "showcaseSummary" TEXT,
  ADD COLUMN "showcaseTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "demoUrl" TEXT;

CREATE TABLE "VaporwareAudit" (
  "id" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "realityScore" DOUBLE PRECISION NOT NULL,
  "verifiedClaims" JSONB NOT NULL,
  "unverifiedClaims" JSONB NOT NULL,
  "summary" TEXT NOT NULL,
  "modelUsed" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VaporwareAudit_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VivaQuestionSet" (
  "id" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "questions" JSONB NOT NULL,
  "modelUsed" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VivaQuestionSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RubricCriterion" (
  "id" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "maxPoints" DOUBLE PRECISION NOT NULL,
  "weight" DOUBLE PRECISION NOT NULL,
  "order" INTEGER NOT NULL,
  CONSTRAINT "RubricCriterion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RubricEvaluation" (
  "id" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "studentId" TEXT,
  "evaluatorId" TEXT NOT NULL,
  "scores" JSONB NOT NULL,
  "totalScore" DOUBLE PRECISION NOT NULL,
  "feedback" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RubricEvaluation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VaporwareAudit_teamId_createdAt_idx" ON "VaporwareAudit"("teamId", "createdAt");
CREATE INDEX "VaporwareAudit_courseId_createdAt_idx" ON "VaporwareAudit"("courseId", "createdAt");
CREATE INDEX "VivaQuestionSet_teamId_studentId_createdAt_idx" ON "VivaQuestionSet"("teamId", "studentId", "createdAt");
CREATE INDEX "VivaQuestionSet_courseId_createdAt_idx" ON "VivaQuestionSet"("courseId", "createdAt");
CREATE UNIQUE INDEX "RubricCriterion_courseId_order_key" ON "RubricCriterion"("courseId", "order");
CREATE INDEX "RubricEvaluation_courseId_teamId_studentId_idx" ON "RubricEvaluation"("courseId", "teamId", "studentId");

ALTER TABLE "VaporwareAudit"
  ADD CONSTRAINT "VaporwareAudit_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "VaporwareAudit_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "VivaQuestionSet"
  ADD CONSTRAINT "VivaQuestionSet_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "VivaQuestionSet_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "VivaQuestionSet_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RubricCriterion"
  ADD CONSTRAINT "RubricCriterion_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RubricEvaluation"
  ADD CONSTRAINT "RubricEvaluation_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RubricEvaluation_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RubricEvaluation_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "RubricEvaluation_evaluatorId_fkey"
  FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
