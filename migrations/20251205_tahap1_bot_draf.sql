-- ============================================================
-- Tahap 1 (bot Telegram): tabel draf hasil bacaan AI bot.
-- IDEMPOTEN — aman dijalankan berulang (semua IF NOT EXISTS).
-- Perubahan HANYA MENAMBAH (tabel baru); tidak mengubah/menghapus
-- data lama. Tidak wajib dijalankan manual: aplikasi menyinkronkan
-- skema otomatis saat menyala (src/lib/schema-bootstrap.ts).
-- Jika ingin menjalankan manual di Neon: buka SQL Editor branch
-- "main", jalankan seluruh isi file ini.
-- ============================================================

CREATE TABLE IF NOT EXISTS "BotDraft" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "messageId" TEXT,
  "userId" TEXT,
  "tournamentId" TEXT NOT NULL,
  "matchNumber" INTEGER,
  "results" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'AKTIF',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BotDraft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "BotDraft_provider_chatId_status_idx"
  ON "BotDraft"("provider", "chatId", "status");
CREATE INDEX IF NOT EXISTS "BotDraft_tournamentId_status_idx"
  ON "BotDraft"("tournamentId", "status");

-- ============================================================
-- Query untuk mengecek hasil setelah dijalankan:
--
-- SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns
--  WHERE table_name = 'BotDraft'
--  ORDER BY ordinal_position;
-- -- Harus menampilkan 12 kolom (id, provider, chatId, messageId,
-- -- userId, tournamentId, matchNumber, results, status,
-- -- createdAt, updatedAt, expiresAt)
--
-- SELECT indexname FROM pg_indexes WHERE tablename = 'BotDraft';
-- -- Harus: BotDraft_pkey, BotDraft_provider_chatId_status_idx,
-- --        BotDraft_tournamentId_status_idx
-- ============================================================
