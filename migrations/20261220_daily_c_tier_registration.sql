-- Siklus pendaftaran harian C-tier: additive dan aman dijalankan berulang.
ALTER TABLE "SlotConfig" ADD COLUMN IF NOT EXISTS "dailyEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SlotConfig" ADD COLUMN IF NOT EXISTS "dailyTournamentId" TEXT;
ALTER TABLE "SlotConfig" ADD COLUMN IF NOT EXISTS "dailySlotTime" TEXT NOT NULL DEFAULT '20:00';
ALTER TABLE "SlotConfig" ADD COLUMN IF NOT EXISTS "dailyGameMode" TEXT NOT NULL DEFAULT 'BR';
ALTER TABLE "SlotConfig" ADD COLUMN IF NOT EXISTS "dailyFee" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SlotSchedule" ADD COLUMN IF NOT EXISTS "dailyTier" INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS "SlotSchedule_dailyTier_key"
  ON "SlotSchedule"("slotDate", "tournamentId", "gameMode", "dailyTier")
  WHERE "dailyTier" IS NOT NULL;

ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);
ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "originalScheduleId" TEXT;
ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "allocationNotice" TEXT;
