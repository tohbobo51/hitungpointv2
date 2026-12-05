import { and, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { saveMatch } from '@/lib/match-service'
import { botDrafts, sessionDb, SessionError, tournaments, type DraftResultRow } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

const DRAFT_TTL_MS = 15 * 60 * 1000

interface DraftRecord {
  id: string
  provider: string
  chatId: string
  tournamentId: string
  tournamentName: string
  matchNumber: number | null
  results: DraftResultRow[]
  status: string
  expiresAt: string
  expired: boolean
}

async function loadDraft(id: string): Promise<DraftRecord | null> {
  const [row] = await sessionDb.select().from(botDrafts).where(eq(botDrafts.id, id))
  if (!row) return null
  const [t] = await sessionDb.select({ name: tournaments.name }).from(tournaments).where(eq(tournaments.id, row.tournamentId))
  return {
    id: row.id,
    provider: row.provider,
    chatId: row.chatId,
    tournamentId: row.tournamentId,
    tournamentName: t?.name ?? 'seri ini',
    matchNumber: row.matchNumber,
    results: Array.isArray(row.results) ? row.results : [],
    status: row.status,
    expiresAt: row.expiresAt.toISOString(),
    expired: row.status === 'AKTIF' && row.expiresAt.getTime() <= Date.now(),
  }
}

/** GET — baca draf untuk editor web (wajib login admin) */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  const { id } = await params
  const draft = await loadDraft(id)
  if (!draft) return NextResponse.json({ error: 'Draf tidak ditemukan.' }, { status: 404 })
  return NextResponse.json(draft)
}

/**
 * POST — simpan draf yang sudah diedit admin di web menjadi match.
 * Body: { matchNumber: number, results: [{rank, teamName, kills}] }
 * Draf klaim atomik AKTIF→TERSIMPAN supaya tombol bot dan web tidak
 * bisa menyimpan dua kali.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdminSession()
  if (!admin) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  const { id } = await params

  let body: { matchNumber?: number; results?: Array<{ rank?: number; teamName?: string; kills?: number }> }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body tidak valid.' }, { status: 400 })
  }

  const [row] = await sessionDb.select().from(botDrafts).where(eq(botDrafts.id, id))
  if (!row) return NextResponse.json({ error: 'Draf tidak ditemukan.' }, { status: 404 })

  if (row.status === 'TERSIMPAN') {
    return NextResponse.json({ error: 'Draf ini sudah tersimpan sebelumnya (kemungkinan dari tombol bot).' }, { status: 409 })
  }
  if (row.status !== 'AKTIF') {
    return NextResponse.json({ error: `Draf tidak aktif (status: ${row.status}).` }, { status: 409 })
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    await sessionDb
      .update(botDrafts)
      .set({ status: 'KEDALUWARSA', updatedAt: new Date() })
      .where(and(eq(botDrafts.id, id), eq(botDrafts.status, 'AKTIF')))
    return NextResponse.json({ error: 'Draf sudah kedaluwarsa (15 menit). Kirim ulang screenshot di bot.' }, { status: 410 })
  }

  const matchNumber = Math.round(Number(body.matchNumber ?? row.matchNumber))
  if (!Number.isFinite(matchNumber) || matchNumber < 1 || matchNumber > 50) {
    return NextResponse.json({ error: 'Nomor match tidak valid (1-50).' }, { status: 400 })
  }

  const rawResults = Array.isArray(body.results) ? body.results : []
  if (rawResults.length === 0) {
    return NextResponse.json({ error: 'Daftar hasil kosong.' }, { status: 400 })
  }

  // Klaim atomik (anti dobel simpan web vs tombol bot)
  const claimed = await sessionDb
    .update(botDrafts)
    .set({ status: 'TERSIMPAN', updatedAt: new Date(), matchNumber })
    .where(and(eq(botDrafts.id, id), eq(botDrafts.status, 'AKTIF')))
    .returning({ id: botDrafts.id })
  if (claimed.length === 0) {
    return NextResponse.json({ error: 'Draf ini baru saja diproses dari sisi lain.' }, { status: 409 })
  }

  try {
    const out = await saveMatch({
      tournamentId: row.tournamentId,
      matchNumber,
      results: rawResults.map((r) => ({
        rank: Math.round(Number(r?.rank) || 0),
        teamName: String(r?.teamName ?? '').trim(),
        kills: Math.round(Number(r?.kills) || 0),
      })),
      actor: `web-draft:${admin.email}`,
    })
    return NextResponse.json({ ok: true, matchNumber, duplicateOf: out.duplicateOf })
  } catch (error) {
    // Gagal → buka draf lagi supaya admin bisa memperbaiki
    await sessionDb
      .update(botDrafts)
      .set({ status: 'AKTIF', updatedAt: new Date() })
      .where(and(eq(botDrafts.id, id), eq(botDrafts.status, 'TERSIMPAN')))
    if (error instanceof SessionError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('POST /api/bot/draft/[id] error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan match.' }, { status: 500 })
  }
}
