// ============================================================
// Sinkronisasi skema database saat aplikasi menyala (idempoten).
// Vercel build tidak lagi menjalankan `prisma db push` (supaya build
// tidak gagal saat database sulit dijangkau). Karena itu kolom/tabel
// baru divalidasi di sini setiap server cold-start.
// Semua perintah memakai IF NOT EXISTS sehingga aman dijalankan berulang.
// ============================================================

import { Pool } from 'pg'

const SCHEMA_SQL = `
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN NULL;
END$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SessionStatus') THEN
    CREATE TYPE "SessionStatus" AS ENUM ('AKAN_DATANG', 'BERLANGSUNG', 'SELESAI');
  END IF;
END$$;

ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "status" "SessionStatus" NOT NULL DEFAULT 'BERLANGSUNG';
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "startedAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "reopenedAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "reopenedBy" TEXT;

-- Champion Rush (opsional per seri): 0 = sistem biasa.
-- rushPoint = target poin (mis. 80/90); rushMaxMatch = batas total match (0 = unlimited).
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "rushPoint" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Tournament" ADD COLUMN IF NOT EXISTS "rushMaxMatch" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "Tim" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Tim_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Tim_normalizedName_key" ON "Tim"("normalizedName");

CREATE TABLE IF NOT EXISTS "SessionSnapshot" (
  "id" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "tournamentName" TEXT NOT NULL,
  "matches" JSONB NOT NULL,
  "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedBy" TEXT NOT NULL,
  CONSTRAINT "SessionSnapshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SessionSnapshot_tournamentId_version_key"
  ON "SessionSnapshot"("tournamentId", "version");

CREATE TABLE IF NOT EXISTS "HasilSesi" (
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
  CONSTRAINT "HasilSesi_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HasilSesi_snapshotId_timId_key"
  ON "HasilSesi"("snapshotId", "timId");
CREATE UNIQUE INDEX IF NOT EXISTS "HasilSesi_snapshotId_position_key"
  ON "HasilSesi"("snapshotId", "position");
CREATE INDEX IF NOT EXISTS "HasilSesi_timId_idx" ON "HasilSesi"("timId");

CREATE TABLE IF NOT EXISTS "SessionAudit" (
  "id" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SessionAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SessionAudit_tournamentId_createdAt_idx"
  ON "SessionAudit"("tournamentId", "createdAt");

ALTER TABLE "Team" ADD COLUMN IF NOT EXISTS "timId" TEXT;
ALTER TABLE "Team" ADD COLUMN IF NOT EXISTS "players" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "TeamResult" ADD COLUMN IF NOT EXISTS "timId" TEXT;

-- Soft delete match: data tetap ada, bisa dipulihkan admin
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "deletedBy" TEXT;

-- Kill per pemain (untuk statistik MVP) disimpan sebagai JSON
ALTER TABLE "TeamResult" ADD COLUMN IF NOT EXISTS "playerKills" JSONB;

-- Fitur alias nama tim sudah dihapus (aplikasi memakai Daftar Tim Resmi).
-- Tabel lamanya dibuang agar data alias lama tidak dipakai lagi.
DROP TABLE IF EXISTS "TeamAlias";

-- Sidik jari screenshot: mencegah match ganda karena gambar yang sama
CREATE TABLE IF NOT EXISTS "ScreenshotHash" (
  "id" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "matchNumber" INTEGER,
  "hash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScreenshotHash_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ScreenshotHash_tournamentId_hash_key"
  ON "ScreenshotHash"("tournamentId", "hash");
CREATE INDEX IF NOT EXISTS "ScreenshotHash_tournamentId_createdAt_idx"
  ON "ScreenshotHash"("tournamentId", "createdAt");

-- Bot WhatsApp/Telegram (TABEL LAMA): satu seri per chat.
-- Dibiarkan apa adanya — tidak diubah/dihapus. Bot sekarang memakai
-- BotChatSession di bawah; isi lama disalin ke sana oleh bot-sessions.ts.
CREATE TABLE IF NOT EXISTS "BotBinding" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BotBinding_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BotBinding_provider_chatId_key"
  ON "BotBinding"("provider", "chatId");
CREATE INDEX IF NOT EXISTS "BotBinding_tournamentId_idx"
  ON "BotBinding"("tournamentId");

-- Satu chat bisa terhubung ke BANYAK seri; tepat satu yang aktif.
-- Menambah saja: tabel & indeks baru, data lama tidak disentuh.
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
-- Maksimal SATU seri aktif per chat (indeks unik hanya untuk baris aktif)
CREATE UNIQUE INDEX IF NOT EXISTS "BotChatSession_active_key"
  ON "BotChatSession"("provider", "chatId") WHERE "active" = true;

CREATE TABLE IF NOT EXISTS "BotPairing" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "tournamentId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BotPairing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BotPairing_code_key" ON "BotPairing"("code");
CREATE INDEX IF NOT EXISTS "BotPairing_tournamentId_idx"
  ON "BotPairing"("tournamentId");

-- Buffer 1-2 screenshot yang sedang menunggu diproses oleh bot
CREATE TABLE IF NOT EXISTS "BotPending" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "images" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BotPending_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BotPending_provider_chatId_key"
  ON "BotPending"("provider", "chatId");

-- Draf hasil bacaan AI bot yang menunggu konfirmasi admin (Simpan/Batal/
-- Ganti nomor/Edit di web). Tambah-saja: tidak menyentuh data lama.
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

-- ------------------------------------------------------------
-- DAFTAR SLOT ONLINE (Tahap 2). Hanya menambah tabel & indeks baru.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "SlotConfig" (
  "id" TEXT NOT NULL,
  "merchantName" TEXT NOT NULL DEFAULT '',
  "qrisImage" TEXT,
  "qrisFileId" TEXT,
  "qrisUpdatedAt" TIMESTAMP(3),
  "holdMinutes" INTEGER NOT NULL DEFAULT 30,
  "maxPerUser" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SlotConfig_pkey" PRIMARY KEY ("id")
);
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
CREATE INDEX IF NOT EXISTS "SlotSchedule_slotDate_slotTime_idx" ON "SlotSchedule"("slotDate", "slotTime");
ALTER TABLE "SlotSchedule" ADD COLUMN IF NOT EXISTS "gameMode" TEXT NOT NULL DEFAULT 'BR';
CREATE INDEX IF NOT EXISTS "SlotSchedule_gameMode_status_idx" ON "SlotSchedule"("gameMode", "status");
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
DROP INDEX IF EXISTS "SlotSchedule_cycleId_slotDate_key";
CREATE UNIQUE INDEX IF NOT EXISTS "SlotSchedule_cycleId_slotDate_slotTime_key" ON "SlotSchedule"("cycleId", "slotDate", "slotTime");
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
  "whatsappNumber" TEXT,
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
ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "whatsappNumber" TEXT;
ALTER TABLE "SlotRegistration" ADD COLUMN IF NOT EXISTS "groupWhatsappNumber" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "SlotRegistration_code_key" ON "SlotRegistration"("code");
CREATE INDEX IF NOT EXISTS "SlotRegistration_scheduleId_status_idx"
  ON "SlotRegistration"("scheduleId", "status");
CREATE INDEX IF NOT EXISTS "SlotRegistration_provider_chatId_idx"
  ON "SlotRegistration"("provider", "chatId");
CREATE INDEX IF NOT EXISTS "SlotRegistration_userId_status_idx"
  ON "SlotRegistration"("userId", "status");
CREATE INDEX IF NOT EXISTS "SlotRegistration_status_heldUntil_idx"
  ON "SlotRegistration"("status", "heldUntil");
CREATE TABLE IF NOT EXISTS "DuitkuPayment" (
  "id" TEXT NOT NULL,
  "registrationId" TEXT NOT NULL,
  "merchantOrderId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "reference" TEXT,
  "paymentUrl" TEXT,
  "paymentCode" TEXT,
  "status" TEXT NOT NULL DEFAULT 'CREATING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DuitkuPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DuitkuPayment_merchantOrderId_key"
  ON "DuitkuPayment"("merchantOrderId");
CREATE INDEX IF NOT EXISTS "DuitkuPayment_registrationId_createdAt_idx"
  ON "DuitkuPayment"("registrationId", "createdAt");
CREATE TABLE IF NOT EXISTS "MidtransPayment" (
  "id" TEXT NOT NULL,
  "registrationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "snapToken" TEXT,
  "paymentUrl" TEXT,
  "transactionId" TEXT,
  "paymentType" TEXT,
  "status" TEXT NOT NULL DEFAULT 'CREATING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MidtransPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MidtransPayment_orderId_key"
  ON "MidtransPayment"("orderId");
CREATE INDEX IF NOT EXISTS "MidtransPayment_registrationId_createdAt_idx"
  ON "MidtransPayment"("registrationId", "createdAt");
CREATE TABLE IF NOT EXISTS "IpaymuPayment" (
  "id" TEXT NOT NULL, "registrationId" TEXT NOT NULL, "referenceId" TEXT NOT NULL, "sessionId" TEXT, "email" TEXT NOT NULL,
  "amount" INTEGER NOT NULL, "paymentUrl" TEXT, "status" TEXT NOT NULL DEFAULT 'CREATING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IpaymuPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "IpaymuPayment_referenceId_key" ON "IpaymuPayment"("referenceId");
CREATE INDEX IF NOT EXISTS "IpaymuPayment_registrationId_createdAt_idx" ON "IpaymuPayment"("registrationId", "createdAt");
CREATE TABLE IF NOT EXISTS "BinderPayPayment" (
  "id" TEXT NOT NULL,
  "registrationId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "linkId" TEXT,
  "email" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "paymentUrl" TEXT,
  "status" TEXT NOT NULL DEFAULT 'CREATING',
  "callbackExternalId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BinderPayPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BinderPayPayment_externalId_key" ON "BinderPayPayment"("externalId");
CREATE INDEX IF NOT EXISTS "BinderPayPayment_registrationId_idx" ON "BinderPayPayment"("registrationId");
CREATE INDEX IF NOT EXISTS "BinderPayPayment_createdAt_idx" ON "BinderPayPayment"("createdAt");
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'LINK';
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "qrContent" TEXT;
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "qrUrl" TEXT;
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "contractId" TEXT;
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "payableAmount" INTEGER;
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "feeAmount" INTEGER;
ALTER TABLE "BinderPayPayment" ADD COLUMN IF NOT EXISTS "expiredAt" TIMESTAMP(3);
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

CREATE INDEX IF NOT EXISTS "Tournament_status_closedAt_id_idx"
  ON "Tournament"("status", "closedAt", "id");

DO $$
BEGIN
  CREATE INDEX IF NOT EXISTS "Tim_normalizedName_trgm_idx"
    ON "Tim" USING GIN ("normalizedName" gin_trgm_ops);
EXCEPTION
  WHEN insufficient_privilege OR undefined_function OR undefined_object OR feature_not_supported THEN NULL;
END$$;
`

type GlobalWithBootstrap = { __schemaReady?: boolean; __schemaPromise?: Promise<SchemaSyncResult> }
const globalStore = globalThis as unknown as GlobalWithBootstrap

export { SCHEMA_SQL }

export interface SchemaSyncResult {
  ok: boolean
  error?: string
}

/**
 * Pastikan kolom/tabel yang dibutuhkan aplikasi sudah ada.
 * Aman dipanggil berulang; hasil sukses di-cache per proses.
 */
export async function ensureDatabaseSchema(): Promise<SchemaSyncResult> {
  if (globalStore.__schemaReady) return { ok: true }
  if (globalStore.__schemaPromise) return globalStore.__schemaPromise

  const connectionString = process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED
  if (!connectionString) {
    return { ok: false, error: 'DATABASE_URL belum diisi di environment.' }
  }

  const pending = (async (): Promise<SchemaSyncResult> => {
    const pool = new Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 5_000,
    })
    try {
      await pool.query(SCHEMA_SQL)
      globalStore.__schemaReady = true
      console.log('[schema] skema database sudah sinkron')
      return { ok: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('[schema] gagal sinkronisasi skema database:', message)
      return { ok: false, error: message }
    } finally {
      await pool.end().catch(() => {})
    }
  })()
  globalStore.__schemaPromise = pending
  const result = await pending
  if (!result.ok) globalStore.__schemaPromise = undefined
  return result
}
