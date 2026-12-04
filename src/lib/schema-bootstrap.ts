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

type GlobalWithBootstrap = { __schemaReady?: boolean }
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

  const connectionString = process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED
  if (!connectionString) {
    return { ok: false, error: 'DATABASE_URL belum diisi di environment.' }
  }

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
}
