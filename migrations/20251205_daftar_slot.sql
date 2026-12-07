-- ============================================================
-- DAFTAR SLOT ONLINE (Tahap 2).
-- IDEMPOTEN — aman dijalankan berulang (semua IF NOT EXISTS).
-- Perubahan HANYA MENAMBAH: 4 tabel baru + indeksnya. Tabel dan data
-- lama TIDAK diubah, TIDAK dihapus, TIDAK dipindahkan.
--
-- Tidak wajib dijalankan manual: aplikasi membuat tabel ini otomatis
-- saat menyala (src/lib/schema-bootstrap.ts). File ini untuk cadangan
-- atau bila Anda ingin membuatnya lebih dulu.
--
-- CARA DI NEON SEBELUM NAIK KE PRODUCTION:
--   1. Buat dulu branch backup di Neon (Projects → Branches →
--      "Create branch" → pilih tipe "schema-and-data" → beri nama
--      mis. "backup-sebelum-daftar-slot").
--   2. Pilih branch "main" → SQL Editor → tempel seluruh isi file ini
--      → Run. Aman walaupun tabelnya sudah ada.
-- ============================================================

-- Pengaturan daftar slot: nama merchant, gambar QRIS statis (data URL),
-- lama tahan slot (menit), batas slot aktif per peserta. Satu baris: id='main'.
CREATE TABLE IF NOT EXISTS "SlotConfig" (
  "id" TEXT NOT NULL,
  "merchantName" TEXT NOT NULL DEFAULT '',
  "qrisImage" TEXT,
  "qrisFileId" TEXT,
  "qrisUpdatedAt" TIMESTAMP(3),
  "holdMinutes" INTEGER NOT NULL DEFAULT 30,
  "maxPerUser" INTEGER NOT NULL DEFAULT 2,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotConfig_pkey" PRIMARY KEY ("id")
);

-- Jadwal slot: tanggal, jam, kode/label (mis. "20:00 C1"), jumlah slot,
-- biaya, status BUKA/TUTUP, dan seri tujuan (tim yang diterima masuk ke
-- Daftar Tim Resmi seri itu).
CREATE TABLE IF NOT EXISTS "SlotSchedule" (
  "id" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "slotDate" TEXT NOT NULL,
  "slotTime" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "maxSlots" INTEGER NOT NULL DEFAULT 12,
  "fee" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'TUTUP',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotSchedule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SlotSchedule_tournamentId_idx" ON "SlotSchedule"("tournamentId");
CREATE INDEX IF NOT EXISTS "SlotSchedule_status_idx" ON "SlotSchedule"("status");
CREATE INDEX IF NOT EXISTS "SlotSchedule_slotDate_slotTime_idx"
  ON "SlotSchedule"("slotDate", "slotTime");

-- Pendaftaran tim ke satu jadwal slot.
-- status: MENUNGGU_BUKTI | MENUNGGU_VERIFIKASI | DITERIMA | DITOLAK
--       | KEDALUWARSA | DIBATALKAN
CREATE TABLE IF NOT EXISTS "SlotRegistration" (
  "id" TEXT NOT NULL,
  "scheduleId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "userName" TEXT,
  "userHandle" TEXT,
  "teamName" TEXT NOT NULL,
  "representative" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'MENUNGGU_BUKTI',
  "code" TEXT NOT NULL,
  "heldUntil" TIMESTAMP(3),
  "overQuota" BOOLEAN NOT NULL DEFAULT false,
  "proofFileId" TEXT,
  "proofAsDocument" BOOLEAN NOT NULL DEFAULT false,
  "proofImage" TEXT,
  "proofSentAt" TIMESTAMP(3),
  "decidedAt" TIMESTAMP(3),
  "decidedBy" TEXT,
  "rejectReason" TEXT,
  "adminNotices" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotRegistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SlotRegistration_code_key"
  ON "SlotRegistration"("code");
CREATE INDEX IF NOT EXISTS "SlotRegistration_scheduleId_status_idx"
  ON "SlotRegistration"("scheduleId", "status");
CREATE INDEX IF NOT EXISTS "SlotRegistration_provider_chatId_idx"
  ON "SlotRegistration"("provider", "chatId");
CREATE INDEX IF NOT EXISTS "SlotRegistration_userId_status_idx"
  ON "SlotRegistration"("userId", "status");
CREATE INDEX IF NOT EXISTS "SlotRegistration_status_heldUntil_idx"
  ON "SlotRegistration"("status", "heldUntil");

-- Langkah percakapan daftar slot per chat (menunggu nama tim / alasan).
CREATE TABLE IF NOT EXISTS "SlotFlow" (
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "step" TEXT NOT NULL,
  "scheduleId" TEXT,
  "registrationId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotFlow_pkey" PRIMARY KEY ("provider", "chatId")
);

-- ============================================================
-- Query untuk MENGECEK hasil (jalankan setelah perintah di atas):
--
-- SELECT table_name FROM information_schema.tables
--  WHERE table_name IN ('SlotConfig','SlotSchedule','SlotRegistration','SlotFlow')
--  ORDER BY table_name;
-- -- Harus 4 baris: SlotConfig, SlotFlow, SlotRegistration, SlotSchedule
--
-- SELECT table_name, count(*) AS kolom
--   FROM information_schema.columns
--  WHERE table_name IN ('SlotConfig','SlotSchedule','SlotRegistration','SlotFlow')
--  GROUP BY table_name ORDER BY table_name;
-- -- Harus: SlotConfig 8, SlotFlow 7, SlotRegistration 23, SlotSchedule 10
--
-- SELECT tablename, count(*) AS indeks FROM pg_indexes
--  WHERE tablename IN ('SlotConfig','SlotSchedule','SlotRegistration','SlotFlow')
--  GROUP BY tablename ORDER BY tablename;
-- -- Harus: SlotConfig 1, SlotFlow 1, SlotRegistration 6, SlotSchedule 4
--
-- SELECT status, count(*) FROM "SlotRegistration" GROUP BY status;
-- -- Kosong dulu (baru ada data setelah peserta mendaftar)
-- ============================================================
