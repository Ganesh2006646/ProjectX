BEGIN;

ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Course" ADD COLUMN "joinCodeEnabled" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "joinCodeExpiresAt" TIMESTAMP(3) DEFAULT (now() + interval '30 days');

-- Legacy showcases need fresh consents for their current content.
ALTER TABLE "Team" ADD COLUMN "showcaseEndorsedById" TEXT,
    ADD COLUMN "showcaseApprovedById" TEXT;
UPDATE "Team" SET "isPublishedToShowcase" = false WHERE "isPublishedToShowcase";
ALTER TABLE "Team" ADD CONSTRAINT "Team_showcase_dual_consent"
    CHECK (NOT "isPublishedToShowcase" OR ("showcaseEndorsedById" IS NOT NULL
        AND "showcaseApprovedById" IS NOT NULL AND "showcaseEndorsedById" <> "showcaseApprovedById"));

CREATE FUNCTION reset_showcase_on_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(OLD.name, OLD.description, OLD."githubRepoUrl", OLD."readmeContent",
           OLD."showcaseSummary", OLD."showcaseTags", OLD."demoUrl")
       IS DISTINCT FROM
       ROW(NEW.name, NEW.description, NEW."githubRepoUrl", NEW."readmeContent",
           NEW."showcaseSummary", NEW."showcaseTags", NEW."demoUrl") THEN
        NEW."showcaseEndorsedById" := NULL;
        NEW."showcaseApprovedById" := NULL;
        NEW."isPublishedToShowcase" := false;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER team_showcase_content_change BEFORE UPDATE ON "Team"
    FOR EACH ROW EXECUTE FUNCTION reset_showcase_on_edit();

ALTER TABLE "TeamMember" ADD COLUMN "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "membershipRole" "Role" NOT NULL DEFAULT 'STUDENT';
CREATE UNIQUE INDEX "Team_id_courseId_key" ON "Team" (id, "courseId");
CREATE UNIQUE INDEX "User_id_role_membership_key" ON "User" (id, role);
ALTER TABLE "TeamMember"
    ADD CONSTRAINT "TeamMember_student_role_check" CHECK ("membershipRole" = 'STUDENT'),
    ADD CONSTRAINT "TeamMember_enrolled_fkey" FOREIGN KEY ("userId", "courseId")
        REFERENCES "CourseMembership" ("userId", "courseId") ON DELETE CASCADE,
    ADD CONSTRAINT "TeamMember_team_course_fkey" FOREIGN KEY ("teamId", "courseId")
        REFERENCES "Team" (id, "courseId") ON DELETE CASCADE,
    ADD CONSTRAINT "TeamMember_user_role_fkey" FOREIGN KEY ("userId", "membershipRole")
        REFERENCES "User" (id, role) ON DELETE CASCADE;

CREATE FUNCTION revoke_lead_showcase_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "Team" SET "showcaseApprovedById" = NULL, "isPublishedToShowcase" = false
    WHERE id = OLD."teamId" AND "showcaseApprovedById" = OLD."userId";
    RETURN OLD;
END $$;
CREATE TRIGGER team_showcase_member_removal AFTER DELETE ON "TeamMember"
    FOR EACH ROW EXECUTE FUNCTION revoke_lead_showcase_approval();

ALTER TABLE "ReadmeEmbedding" ADD CONSTRAINT "ReadmeEmbedding_team_course_fkey"
    FOREIGN KEY ("teamId", "courseId") REFERENCES "Team" (id, "courseId") ON DELETE CASCADE;

ALTER TABLE "ProjectAssignment" ADD COLUMN "nextVersion" INTEGER NOT NULL DEFAULT 1;
UPDATE "ProjectAssignment" a SET "nextVersion" = versions.maximum + 1
FROM (SELECT "assignmentId", MAX(version) AS maximum FROM "Submission" GROUP BY "assignmentId") versions
WHERE a.id = versions."assignmentId";

CREATE TABLE "ObjectDeletion" (
    "objectKey" TEXT PRIMARY KEY,
    "deleteAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ObjectDeletion_deleteAfter_idx" ON "ObjectDeletion" ("deleteAfter");

CREATE FUNCTION enqueue_object_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE key TEXT := to_jsonb(OLD) ->> TG_ARGV[0];
BEGIN
    IF key IS NOT NULL AND (TG_OP = 'DELETE' OR key IS DISTINCT FROM to_jsonb(NEW) ->> TG_ARGV[0]) THEN
        INSERT INTO "ObjectDeletion" ("objectKey", "deleteAfter")
        VALUES (key, CURRENT_TIMESTAMP + interval '16 minutes')
        ON CONFLICT ("objectKey") DO UPDATE SET "deleteAfter" = EXCLUDED."deleteAfter";
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER task_attachment_removed AFTER DELETE OR UPDATE OF "attachmentKey" ON "Task"
    FOR EACH ROW EXECUTE FUNCTION enqueue_object_deletion('attachmentKey');
CREATE TRIGGER submission_file_removed AFTER DELETE OR UPDATE OF "objectKey" ON "SubmissionFile"
    FOR EACH ROW EXECUTE FUNCTION enqueue_object_deletion('objectKey');

-- Criteria and grade writes share the course row lock, including writers outside the API.
CREATE FUNCTION protect_graded_rubric() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE course_id TEXT;
BEGIN
    course_id := CASE WHEN TG_OP = 'INSERT' THEN NEW."courseId" ELSE OLD."courseId" END;
    IF TG_OP = 'UPDATE' AND NEW."courseId" <> OLD."courseId" THEN
        RAISE EXCEPTION 'Rubric criteria cannot move between courses' USING ERRCODE = '23514';
    END IF;
    PERFORM id FROM "Course" WHERE id = course_id FOR NO KEY UPDATE;
    IF EXISTS (SELECT 1 FROM "RubricEvaluation" WHERE "courseId" = course_id) THEN
        RAISE EXCEPTION 'A graded rubric cannot be edited' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER lock_graded_rubric BEFORE INSERT OR UPDATE OR DELETE ON "RubricCriterion"
    FOR EACH ROW EXECUTE FUNCTION protect_graded_rubric();

CREATE FUNCTION verify_rubric_scores() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM id FROM "Course" WHERE id = NEW."courseId" FOR NO KEY UPDATE;
    IF jsonb_typeof(NEW.scores) <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_each(NEW.scores) s
        LEFT JOIN "RubricCriterion" c ON c.id = s.key AND c."courseId" = NEW."courseId"
        WHERE c.id IS NULL OR jsonb_typeof(s.value) <> 'number'
            OR CASE WHEN jsonb_typeof(s.value) = 'number' THEN (s.value::text::numeric < 0
                OR s.value::text::numeric > c."maxPoints") ELSE false END
    ) THEN
        RAISE EXCEPTION 'Evaluation scores must match the course rubric' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER verify_evaluation_scores BEFORE INSERT OR UPDATE ON "RubricEvaluation"
    FOR EACH ROW EXECUTE FUNCTION verify_rubric_scores();

COMMIT;
