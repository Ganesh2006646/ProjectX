-- Reconcile foreign-key deletion policies without executing automatically:
-- 1. Allow unsubmitted ProjectAssignment rows to cascade when a Team or Student is deleted
--    (SetNull is invalid due to ProjectAssignment_exactly_one_target_check, while
--     Submission_assignmentId_fkey remains RESTRICT to protect submitted work).
-- 2. Protect RubricEvaluation records with RESTRICT on Course and Team so historical
--    grading data is never silently destroyed by parent deletion.

ALTER TABLE "ProjectAssignment" DROP CONSTRAINT "ProjectAssignment_teamId_fkey";
ALTER TABLE "ProjectAssignment" DROP CONSTRAINT "ProjectAssignment_studentId_fkey";

ALTER TABLE "ProjectAssignment" ADD CONSTRAINT "ProjectAssignment_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProjectAssignment" ADD CONSTRAINT "ProjectAssignment_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RubricEvaluation" DROP CONSTRAINT "RubricEvaluation_courseId_fkey";
ALTER TABLE "RubricEvaluation" DROP CONSTRAINT "RubricEvaluation_teamId_fkey";

ALTER TABLE "RubricEvaluation" ADD CONSTRAINT "RubricEvaluation_courseId_fkey"
  FOREIGN KEY ("courseId") REFERENCES "Course"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RubricEvaluation" ADD CONSTRAINT "RubricEvaluation_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "Team"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
