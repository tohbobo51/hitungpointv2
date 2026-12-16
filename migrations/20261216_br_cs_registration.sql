-- Mode BR/CS dan nomor WhatsApp perwakilan (aditif, aman dijalankan berulang).
ALTER TABLE "SlotSchedule" ADD COLUMN IF NOT EXISTS "gameMode" TEXT NOT NULL DEFAULT 'BR';
ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "whatsappNumber" TEXT;
CREATE INDEX IF NOT EXISTS "SlotSchedule_gameMode_status_idx" ON "SlotSchedule"("gameMode", "status");
