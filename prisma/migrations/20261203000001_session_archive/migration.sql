CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE "SessionStatus" AS ENUM ('AKAN_DATANG', 'BERLANGSUNG', 'SELESAI');

ALTER TABLE "Tournament" ADD COLUMN "status" "SessionStatus" NOT NULL DEFAULT 'BERLANGSUNG', ADD COLUMN "startedAt" TIMESTAMP(3), ADD COLUMN "closedAt" TIMESTAMP(3), ADD COLUMN "reopenedAt" TIMESTAMP(3), ADD COLUMN "reopenedBy" TEXT;

CREATE TABLE "Tim" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Tim_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tim_normalizedName_key" ON "Tim"("normalizedName");
CREATE INDEX "Tim_normalizedName_trgm_idx" ON "Tim" USING GIN ("normalizedName" gin_trgm_ops);
CREATE INDEX "Tournament_status_closedAt_id_idx" ON "Tournament"("status", "closedAt", "id");

ALTER TABLE "Team" ADD COLUMN "timId" TEXT;
ALTER TABLE "TeamResult" ADD COLUMN "timId" TEXT;
ALTER TABLE "Team" ADD CONSTRAINT "Team_timId_fkey" FOREIGN KEY ("timId") REFERENCES "Tim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeamResult" ADD CONSTRAINT "TeamResult_timId_fkey" FOREIGN KEY ("timId") REFERENCES "Tim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Team_timId_idx" ON "Team"("timId");
CREATE INDEX "TeamResult_timId_idx" ON "TeamResult"("timId");

CREATE TABLE "SessionSnapshot" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "tournamentName" TEXT NOT NULL,
    "matches" JSONB NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedBy" TEXT NOT NULL,
    CONSTRAINT "SessionSnapshot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SessionSnapshot_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SessionSnapshot_tournamentId_version_key" ON "SessionSnapshot"("tournamentId", "version");

CREATE TABLE "HasilSesi" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "timId" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "matchesPlayed" INTEGER NOT NULL,
    "kills" INTEGER NOT NULL,
    "placementPoints" INTEGER NOT NULL,
    "killPoints" INTEGER NOT NULL,
    "totalPoints" INTEGER NOT NULL,
    "bestRank" INTEGER NOT NULL,
    "wins" INTEGER NOT NULL,
    CONSTRAINT "HasilSesi_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HasilSesi_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "SessionSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "HasilSesi_timId_fkey" FOREIGN KEY ("timId") REFERENCES "Tim"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "HasilSesi_snapshotId_timId_key" ON "HasilSesi"("snapshotId", "timId");
CREATE UNIQUE INDEX "HasilSesi_snapshotId_position_key" ON "HasilSesi"("snapshotId", "position");
CREATE INDEX "HasilSesi_timId_idx" ON "HasilSesi"("timId");

CREATE TABLE "SessionAudit" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SessionAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SessionAudit_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "SessionAudit_tournamentId_createdAt_idx" ON "SessionAudit"("tournamentId", "createdAt");
