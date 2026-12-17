-- Prepare unique constraint on RubricEvaluation (courseId, teamId, studentId)
-- using NULLS NOT DISTINCT so both per-student evaluations (studentId IS NOT NULL)
-- and team-level evaluations (studentId IS NULL) are uniquely constrained.
-- Do not execute automatically.

DELETE FROM "RubricEvaluation" AS duplicate
USING (
  SELECT "id"
  FROM (
    SELECT
      "id",
      ROW_NUMBER() OVER (
        PARTITION BY "courseId", "teamId", "studentId"
        ORDER BY "updatedAt" DESC, "id" DESC
      ) AS row_num
    FROM "RubricEvaluation"
  ) AS ranked
  WHERE ranked.row_num > 1
) AS obsolete
WHERE duplicate."id" = obsolete."id";

DROP INDEX IF EXISTS "RubricEvaluation_courseId_teamId_studentId_idx";

CREATE UNIQUE INDEX "RubricEvaluation_courseId_teamId_studentId_key"
  ON "RubricEvaluation"("courseId", "teamId", "studentId") NULLS NOT DISTINCT;
