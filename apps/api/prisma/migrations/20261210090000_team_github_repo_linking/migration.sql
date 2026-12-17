-- AlterTable
ALTER TABLE "User"
  ADD COLUMN "githubAccessTokenEncrypted" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Team_githubRepoUrl_key" ON "Team"("githubRepoUrl");

-- Case-insensitive uniqueness safeguard for non-null repository URLs
CREATE UNIQUE INDEX "Team_githubRepoUrl_lower_key"
  ON "Team" (LOWER("githubRepoUrl"))
  WHERE "githubRepoUrl" IS NOT NULL;
