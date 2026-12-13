CREATE SCHEMA IF NOT EXISTS "public";

CREATE TABLE "Tournament" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Tournament_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Match" (
    "id" SERIAL NOT NULL,
    "matchNumber" INTEGER NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamResult" (
    "id" TEXT NOT NULL,
    "matchId" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,
    "teamName" TEXT NOT NULL,
    "kills" INTEGER NOT NULL,
    "placementPoint" INTEGER NOT NULL,
    "killPoint" INTEGER NOT NULL,
    "totalPoint" INTEGER NOT NULL,
    CONSTRAINT "TeamResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Setting" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "tournamentName" TEXT NOT NULL DEFAULT 'TURNAMEN FREE FIRE',
    "scorerCode" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Setting_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MatchLog" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "matchNumber" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "before" TEXT,
    "after" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamAlias" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "officialName" TEXT NOT NULL,
    CONSTRAINT "TeamAlias_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AiUsage" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("key")
);

CREATE UNIQUE INDEX "Tournament_name_key" ON "Tournament"("name");
CREATE UNIQUE INDEX "Team_tournamentId_name_key" ON "Team"("tournamentId", "name");
CREATE UNIQUE INDEX "Match_tournamentId_matchNumber_key" ON "Match"("tournamentId", "matchNumber");
CREATE INDEX "MatchLog_tournamentId_matchNumber_idx" ON "MatchLog"("tournamentId", "matchNumber");
CREATE UNIQUE INDEX "TeamAlias_tournamentId_alias_key" ON "TeamAlias"("tournamentId", "alias");

ALTER TABLE "Team" ADD CONSTRAINT "Team_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Match" ADD CONSTRAINT "Match_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeamResult" ADD CONSTRAINT "TeamResult_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
