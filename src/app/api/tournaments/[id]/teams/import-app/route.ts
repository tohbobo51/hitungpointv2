import { NextRequest, NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { getAdminSession } from '@/lib/auth'
import { normalizeRosterInput } from '@/lib/roster'
import { ensureIdentity, lockEditableSession, newId, normalizeTeam, sessionDb, SessionError, teams } from '@/lib/session-db'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ id: string }> }

// URL dan kunci publishable Supabase memang publik (ikut di dalam APK); bisa ditimpa lewat env.
const SUPABASE_URL = process.env.APP_SUPABASE_URL || 'https://oyqsiluiisomctsfuciz.supabase.co'
const SUPABASE_KEY = process.env.APP_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_6mxWzqDMA9C1NCF1Hsg9WA_61h_lQYz'
const MAX_TEAMS = 50

/**
 * POST — tambahkan tim yang sudah diterima (dan lunas bila berbayar) dari aplikasi
 * Chat WarungFT. Hanya menambah: tim yang sudah ada tidak diubah atau dihapus.
 */
export async function POST(_request: NextRequest, context: RouteContext) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const { id } = await context.params
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/public_series_roster`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_series_id: id }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      console.error('public_series_roster gagal:', response.status)
      return NextResponse.json({ error: 'Data tim dari aplikasi tidak dapat dimuat.' }, { status: 502 })
    }
    const rows = (await response.json()) as Array<{ team_name: string; representative_name: string | null }>
    const incoming = normalizeRosterInput(
      rows.map((row) => ({ name: row.team_name, players: row.representative_name ? [row.representative_name] : [] }))
    )

    const result = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const previous = await tx.select({ name: teams.name }).from(teams).where(eq(teams.tournamentId, id))
      const known = new Set(previous.map((team) => normalizeTeam(team.name)))
      let added = 0
      let skippedFull = 0
      for (const team of incoming) {
        const key = normalizeTeam(team.name)
        if (known.has(key)) continue
        if (known.size >= MAX_TEAMS) {
          skippedFull += 1
          continue
        }
        const timId = await ensureIdentity(tx, team.name)
        await tx.insert(teams).values({ id: newId(), tournamentId: id, name: team.name, players: team.players ?? [], timId })
        known.add(key)
        added += 1
      }
      const found = await tx
        .select({ id: teams.id, name: teams.name, players: teams.players })
        .from(teams)
        .where(eq(teams.tournamentId, id))
        .orderBy(asc(teams.name))
      return { found, added, skippedFull }
    })

    return NextResponse.json({
      teams: result.found.map((t) => ({ id: t.id, name: t.name, players: t.players ?? [] })),
      added: result.added,
      skippedFull: result.skippedFull,
      eligible: incoming.length,
    })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('POST /api/tournaments/[id]/teams/import-app error:', error)
    return NextResponse.json({ error: 'Gagal mengambil tim dari aplikasi.' }, { status: 500 })
  }
}
