ALTER TABLE "User"
  ADD COLUMN "githubUsername" TEXT,
  ADD COLUMN "avatarUrl" TEXT;

CREATE UNIQUE INDEX "User_githubUsername_key" ON "User"("githubUsername");
