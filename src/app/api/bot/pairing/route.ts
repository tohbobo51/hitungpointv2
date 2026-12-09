import { randomBytes } from 'crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { botPairings, newId, sessionDb, tournaments } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

const CODE_TTL_MS = 15 * 60 * 1000

/** GET kode pairing aktif untuk satu seri (admin) */
export async function GET(request: NextRequest) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
  if (!tournamentId) return NextResponse.json({ error: 'Turnamen belum dipilih.' }, { status: 400 })
  const [active] = await sessionDb
    .select()
    .from(botPairings)
    .where(
      and(
        eq(botPairings.tournamentId, tournamentId),
        isNull(botPairings.usedAt)
      )
    )
    .orderBy(desc(botPairings.createdAt))
  if (!active || active.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ code: null, expiresAt: null })
  }
  return NextResponse.json({ code: active.code, expiresAt: active.expiresAt.toISOString() })
}

/** POST — buat kode pairing baru (admin); kode lama yang belum terpakai hangus */
export async function POST(request: NextRequest) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  try {
    const body = await request.json()
    const tournamentId = String(body?.tournamentId ?? '')
    if (!tournamentId) return NextResponse.json({ error: 'Turnamen belum dipilih.' }, { status: 400 })
    // Kode hanya untuk seri yang benar-benar ada — mencegah chat terhubung ke seri hantu
    const [tournament] = await sessionDb
      .select({ id: tournaments.id })
      .from(tournaments)
      .where(eq(tournaments.id, tournamentId))
      .limit(1)
    if (!tournament) return NextResponse.json({ error: 'Seri tidak ditemukan.' }, { status: 404 })

    const code = randomBytes(3).toString('hex').toUpperCase().slice(0, 6)
    const expiresAt = new Date(Date.now() + CODE_TTL_MS)

    // Hanguskan kode lama yang belum terpakai agar hanya satu kode aktif
    const oldCodes = await sessionDb
      .select({ id: botPairings.id })
      .from(botPairings)
      .where(and(eq(botPairings.tournamentId, tournamentId), isNull(botPairings.usedAt)))
    for (const row of oldCodes) {
      await sessionDb.update(botPairings).set({ usedAt: new Date() }).where(eq(botPairings.id, row.id))
    }

    await sessionDb.insert(botPairings).values({ id: newId(), code, tournamentId, expiresAt })
    return NextResponse.json({ code, expiresAt: expiresAt.toISOString() }, { status: 201 })
  } catch (error) {
    console.error('POST /api/bot/pairing error:', error)
    return NextResponse.json({ error: 'Gagal membuat kode pairing.' }, { status: 500 })
  }
}
