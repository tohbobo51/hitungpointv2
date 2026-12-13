-- ============================================================
-- Bind BANYAK sesi di satu chat bot (Telegram / WhatsApp).
-- IDEMPOTEN — aman dijalankan berulang (semua IF NOT EXISTS).
-- Perubahan HANYA MENAMBAH: satu tabel baru + indeksnya. Tabel dan
-- data lama (termasuk tabel BotBinding yang lama) TIDAK diubah,
-- TIDAK dihapus, TIDAK dipindahkan.
--
-- Tidak wajib dijalankan manual: aplikasi membuat tabel ini otomatis
-- saat menyala (src/lib/schema-bootstrap.ts). File ini untuk cadangan
-- atau bila Anda ingin membuatnya lebih dulu.
--
-- Cara menjalankan manual di Neon: pilih branch "main" → SQL Editor →
-- tempel seluruh isi file ini → Run. Aman walaupun tabelnya sudah ada.
-- ============================================================

CREATE TABLE IF NOT EXISTS "BotChatSession" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT false,
  "addedBy" TEXT,
  "removedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BotChatSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BotChatSession_provider_chatId_tournamentId_key"
  ON "BotChatSession"("provider", "chatId", "tournamentId");
CREATE INDEX IF NOT EXISTS "BotChatSession_provider_chatId_idx"
  ON "BotChatSession"("provider", "chatId");
CREATE INDEX IF NOT EXISTS "BotChatSession_tournamentId_idx"
  ON "BotChatSession"("tournamentId");
CREATE UNIQUE INDEX IF NOT EXISTS "BotChatSession_active_key"
  ON "BotChatSession"("provider", "chatId") WHERE "active" = true;

-- ============================================================
-- Query untuk MENGECEK hasil (jalankan setelah perintah di atas):
--
-- SELECT column_name, data_type
--   FROM information_schema.columns
--  WHERE table_name = 'BotChatSession'
--  ORDER BY ordinal_position;
-- -- Harus 8 baris: id, provider, chatId, tournamentId, active,
-- -- addedBy, removedAt, createdAt
--
-- SELECT indexname FROM pg_indexes
--  WHERE tablename = 'BotChatSession' ORDER BY indexname;
-- -- Harus 5 baris: BotChatSession_active_key,
-- -- BotChatSession_pkey, BotChatSession_provider_chatId_idx,
-- -- BotChatSession_provider_chatId_tournamentId_key,
-- -- BotChatSession_tournamentId_idx
--
-- SELECT provider, "chatId", count(*) AS total,
--        count(*) FILTER (WHERE active) AS aktif
--   FROM "BotChatSession"
--  WHERE "removedAt" IS NULL
--  GROUP BY provider, "chatId";
-- -- Kolom "aktif" tidak boleh lebih dari 1 untuk satu chat
-- ============================================================
