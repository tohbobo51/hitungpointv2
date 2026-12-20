-- Siklus harian slot: jadwal dihasilkan otomatis tiap hari (aditif, aman dijalankan berulang).
CREATE TABLE IF NOT EXISTS "SlotCycle" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "gameMode" TEXT NOT NULL DEFAULT 'BR',
  "slotTime" TEXT NOT NULL,
  "maxSlots" INTEGER NOT NULL DEFAULT 12,
  "fee" INTEGER NOT NULL DEFAULT 0,
  "closedDates" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "openHours" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotCycle_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "SlotSchedule" ADD COLUMN IF NOT EXISTS "cycleId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "SlotSchedule_cycleId_slotDate_key" ON "SlotSchedule"("cycleId", "slotDate");
-- Siklus mencakup semua jam main; satu siklus punya banyak sesi per hari
DROP INDEX IF EXISTS "SlotSchedule_cycleId_slotDate_key";
CREATE UNIQUE INDEX IF NOT EXISTS "SlotSchedule_cycleId_slotDate_slotTime_key" ON "SlotSchedule"("cycleId", "slotDate", "slotTime");
