CREATE TYPE "ProjectStatus" AS ENUM (
  'DRAFT',
  'ACTIVE',
  'IN_PROGRESS',
  'COMPLETED',
  'ARCHIVED'
);

CREATE TYPE "SubmissionStatus" AS ENUM (
  'SUBMITTED',
  'UNDER_REVIEW',
  'ACCEPTED',
  'REVISION_REQUIRED'
);

CREATE TABLE "Project" (
  "id" TEXT NOT NULL,
  "courseId" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "objectives" TEXT,
  "requirements" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "submissionInstructions" TEXT,
  "allowedMimeTypes" TEXT[] NOT NULL DEFAULT ARRAY[
    'application/pdf',
    'text/plain',
    'text/markdown',
    'application/zip',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]::TEXT[],
  "maxFileSizeBytes" INTEGER NOT NULL DEFAULT 10485760,
  "maxFiles" INTEGER NOT NULL DEFAULT 10,
  "allowResubmissions" BOOLEAN NOT NULL DEFAULT true,
  "allowLateSubmissions" BOOLEAN NOT NULL DEFAULT false,
  "startsAt" TIMESTAMP(3),
  "deadlineAt" TIMESTAMP(3),
  "status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectAssignment" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "teamId" TEXT,
  "studentId" TEXT,
  "deadlineOverrideAt" TIMESTAMP(3),
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectAssignment_exactly_one_target_check"
    CHECK (("teamId" IS NOT NULL)::INTEGER + ("studentId" IS NOT NULL)::INTEGER = 1)
);

CREATE TABLE "Submission" (
  "id" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "submittedById" TEXT NOT NULL,
  "description" TEXT,
  "repositoryUrl" TEXT,
  "status" "SubmissionStatus" NOT NULL DEFAULT 'SUBMITTED',
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewerId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewComment" TEXT,
  CONSTRAINT "Submission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Submission_version_positive_check" CHECK ("version" > 0)
);

CREATE TABLE "SubmissionFile" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubmissionFile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubmissionFile_size_positive_check" CHECK ("sizeBytes" > 0)
);

CREATE UNIQUE INDEX "ProjectAssignment_projectId_teamId_key"
  ON "ProjectAssignment"("projectId", "teamId");
CREATE UNIQUE INDEX "ProjectAssignment_projectId_studentId_key"
  ON "ProjectAssignment"("projectId", "studentId");
CREATE UNIQUE INDEX "Submission_assignmentId_version_key"
  ON "Submission"("assignmentId", "version");
CREATE UNIQUE INDEX "SubmissionFile_objectKey_key"
  ON "SubmissionFile"("objectKey");
CREATE INDEX "Project_courseId_status_createdAt_idx"
  ON "Project"("courseId", "status", "createdAt");
CREATE INDEX "Project_createdById_createdAt_idx"
  ON "Project"("createdById", "createdAt");
CREATE INDEX "ProjectAssignment_projectId_assignedAt_idx"
  ON "ProjectAssignment"("projectId", "assignedAt");
CREATE INDEX "ProjectAssignment_teamId_idx"
  ON "ProjectAssignment"("teamId");
CREATE INDEX "ProjectAssignment_studentId_idx"
  ON "ProjectAssignment"("studentId");
CREATE INDEX "Submission_assignmentId_submittedAt_idx"
  ON "Submission"("assignmentId", "submittedAt");
CREATE INDEX "Submission_status_submittedAt_idx"
  ON "Submission"("status", "submittedAt");
CREATE INDEX "SubmissionFile_submissionId_createdAt_idx"
  ON "SubmissionFile"("submissionId", "createdAt");

ALTER TABLE "Project" ADD CONSTRAINT "Project_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectAssignment" ADD CONSTRAINT "ProjectAssignment_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectAssignment" ADD CONSTRAINT "ProjectAssignment_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectAssignment" ADD CONSTRAINT "ProjectAssignment_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_assignmentId_fkey"
  FOREIGN KEY ("assignmentId") REFERENCES "ProjectAssignment"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_submittedById_fkey"
  FOREIGN KEY ("submittedById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_reviewerId_fkey"
  FOREIGN KEY ("reviewerId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SubmissionFile" ADD CONSTRAINT "SubmissionFile_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "Submission"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
