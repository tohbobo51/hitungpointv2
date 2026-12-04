import { NextRequest, NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { getAdminSession } from '@/lib/auth'
import { normalizeRosterInput, type RosterTeam } from '@/lib/roster'
import { ensureIdentity, lockEditableSession, newId, normalizeTeam, sessionDb, SessionError, teams } from '@/lib/session-db'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params
  try {
    const found = await sessionDb
      .select({ id: teams.id, name: teams.name, players: teams.players })
      .from(teams)
      .where(eq(teams.tournamentId, id))
      .orderBy(asc(teams.name))
    return NextResponse.json({
      teams: found.map((t) => ({ id: t.id, name: t.name, players: t.players ?? [] })),
    })
  } catch (error) {
    // Fallback: kolom players belum ada di database lama — tampilkan nama tim saja
    try {
      const found = await sessionDb
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .where(eq(teams.tournamentId, id))
        .orderBy(asc(teams.name))
      return NextResponse.json({
        teams: found.map((t) => ({ id: t.id, name: t.name, players: [] as string[] })),
      })
    } catch (fallbackError) {
      console.error('GET /api/tournaments/[id]/teams error:', error, fallbackError)
      return NextResponse.json({ error: 'Gagal memuat daftar tim.' }, { status: 500 })
    }
  }
}

/**
 * PUT — simpan daftar tim resmi + nama perwakilan/pemain.
 * Menerima:
 *   { teams: [{ name, players: ["Siycho", ...] }] }
 *   { names: ["Nama Tim", ...] }   (kompatibel dengan client lama)
 */
export async function PUT(request: NextRequest, context: RouteContext) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const { id } = await context.params
  try {
    const body = await request.json()
    const rawTeams: unknown[] = Array.isArray(body?.teams) ? body.teams : []
    const legacyNames: unknown[] = Array.isArray(body?.names) ? body.names : []
    const input = rawTeams.length > 0 ? rawTeams : legacyNames.map((name) => ({ name }))
    const parsed: RosterTeam[] = normalizeRosterInput(input)

    const found = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const previous = await tx.select().from(teams).where(eq(teams.tournamentId, id))
      const existing = new Map(previous.map((team) => [normalizeTeam(team.name), team.timId]))
      await tx.delete(teams).where(eq(teams.tournamentId, id))
      for (const team of parsed) {
        const key = normalizeTeam(team.name)
        const timId = existing.has(key) ? existing.get(key) ?? null : await ensureIdentity(tx, team.name)
        await tx.insert(teams).values({
          id: newId(),
          tournamentId: id,
          name: team.name,
          players: team.players ?? [],
          timId,
        })
      }
      return tx
        .select({ id: teams.id, name: teams.name, players: teams.players })
        .from(teams)
        .where(eq(teams.tournamentId, id))
        .orderBy(asc(teams.name))
    })
    return NextResponse.json({
      teams: found.map((t) => ({ id: t.id, name: t.name, players: t.players ?? [] })),
    })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('PUT /api/tournaments/[id]/teams error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan daftar tim.' }, { status: 500 })
  }
}
