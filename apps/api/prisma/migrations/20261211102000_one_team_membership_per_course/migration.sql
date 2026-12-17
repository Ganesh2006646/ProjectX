ALTER TABLE "TeamMember" ADD COLUMN "courseId" TEXT;

UPDATE "TeamMember" tm
SET "courseId" = t."courseId"
FROM "Team" t
WHERE tm."teamId" = t."id";

WITH ranked AS (
  SELECT tm."userId",
         tm."teamId",
         ROW_NUMBER() OVER (
           PARTITION BY tm."courseId", tm."userId"
           ORDER BY tm."teamId"
         ) AS position
  FROM "TeamMember" tm
)
DELETE FROM "TeamMember" tm
USING ranked r
WHERE tm."userId" = r."userId"
  AND tm."teamId" = r."teamId"
  AND r.position > 1;

ALTER TABLE "TeamMember"
  ALTER COLUMN "courseId" SET NOT NULL,
  ADD CONSTRAINT "TeamMember_courseId_fkey"
    FOREIGN KEY ("courseId") REFERENCES "Course"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "TeamMember_courseId_userId_key"
  ON "TeamMember"("courseId", "userId");
