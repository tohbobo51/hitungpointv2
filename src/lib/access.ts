// ============================================================
// Kontrol akses gabungan: Admin (role OWNER/ADMIN), role SCORING, atau Panitia
// (kode akses di header x-scorer-code) untuk halaman /scorer.
// ============================================================

import { randomBytes } from 'crypto'
import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { memberSession } from '@/lib/public-account'

export const SCORER_CODE_HEADER = 'x-scorer-code'

export interface Setting {
  id: string
  tournamentName: string
  scorerCode: string
  updatedAt: Date
}

/** Ambil (atau buat) baris Setting utama */
export async function getSetting(): Promise<Setting> {
  let s = await db.setting.findUnique({ where: { id: 'main' } })
  if (!s) {
    // Kode panitia awal dibuat acak; admin bisa melihat/menggantinya di panel
    const scorerCode = randomBytes(4).toString('hex').toUpperCase()
    s = await db.setting.create({ data: { id: 'main', scorerCode } })
  }
  return s
}

export type Actor =
  | { kind: 'admin'; email: string }
  | { kind: 'scorer'; code: string }
  | null

/**
 * Identifikasi pemanggil: admin login (cookie) ATAU panitia dengan
 * kode akses valid pada header x-scorer-code.
 * Return null jika tidak keduanya → akses ditolak.
 */
export async function getActor(request: NextRequest): Promise<Actor> {
  const session = await getAdminSession()
  if (session) {
    return { kind: 'admin', email: session.email }
  }
  // Akun berrole SCORING boleh input skor tanpa kode panitia
  const member = await memberSession()
  if (member?.role === 'SCORING') {
    return { kind: 'scorer', code: 'role-scoring' }
  }
  const code = request.headers.get(SCORER_CODE_HEADER)?.trim()
  if (code) {
    const setting = await getSetting()
    if (setting.scorerCode && code === setting.scorerCode) {
      return { kind: 'scorer', code }
    }
  }
  return null
}

/** Label aktor untuk MatchLog (kode panitia tidak dicatat demi keamanan) */
export function actorLabel(actor: NonNullable<Actor>): string {
  return actor.kind === 'admin' ? `admin:${actor.email}` : 'panitia'
}
