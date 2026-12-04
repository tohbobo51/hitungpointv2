import { NextRequest, NextResponse } from 'next/server'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getActor, actorLabel } from '@/lib/access'
import { calculateResult, type RawTeamResult } from '@/lib/tournament'
import { aliases, ensureIdentity, lockEditableSession, matches, matchLogs, newId, normalizeTeam, results, sessionDb, SessionError, teams } from '@/lib/session-db'
import { resolveOfficialName, type RosterAlias, type RosterTeam } from '@/lib/roster'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? undefined
    const found = await db.match.findMany({ where: tournamentId ? { tournamentId } : undefined, orderBy: { matchNumber: 'asc' }, include: { results: { orderBy: { rank: 'asc' } } } })
    return NextResponse.json({ matches: found })
  } catch (error) {
    console.error('GET /api/matches error:', error)
    return NextResponse.json({ error: 'Gagal memuat data match.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const actor = await getActor(request)
  if (!actor) return NextResponse.json({ error: 'Akses ditolak. Silakan login sebagai admin atau masukkan kode akses panitia.' }, { status: 401 })
  try {
    const body = await request.json()
    const tournamentId = String(body?.tournamentId ?? '')
    const matchNumber = Math.round(Number(body?.matchNumber))
    const raw: RawTeamResult[] = Array.isArray(body?.results) ? body.results : []
    if (!tournamentId) throw new SessionError('Turnamen belum dipilih.', 400)
    if (!Number.isFinite(matchNumber) || matchNumber < 1 || matchNumber > 50) throw new SessionError('Nomor match tidak valid (1-50).', 400)
    if (!raw.length || raw.length > 50) throw new SessionError('Hasil match harus berisi 1–50 tim.', 400)
    const match = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, tournamentId)
      const aliasRows = await tx.select().from(aliases).where(eq(aliases.tournamentId, tournamentId))
      const aliasList: RosterAlias[] = aliasRows.map((a) => ({ alias: a.alias, officialName: a.officialName }))
      const aliasMap = new Map(aliasRows.map((a) => [normalizeTeam(a.alias), a.officialName.trim()]))
      // Roster + nama pemain: "Siycho" otomatis menjadi "ONIC RAVEN"
      const rosterRows = await tx.select().from(teams).where(eq(teams.tournamentId, tournamentId))
      const rosterTeams: RosterTeam[] = rosterRows.map((t) => ({ name: t.name, players: t.players ?? [] }))
      const seenRanks = new Set<number>()
      const cleaned: RawTeamResult[] = raw.map((r) => {
        const rank = Math.round(Number(r?.rank))
        const inputName = String(r?.teamName ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
        const teamName = aliasMap.get(normalizeTeam(inputName)) ?? resolveOfficialName(inputName, rosterTeams, aliasList)
        const kills = Math.round(Number(r?.kills))
        if (!Number.isFinite(rank) || rank < 1 || rank > 50) throw new SessionError(`Rank tidak valid pada tim "${teamName || '?'}".`, 400)
        if (!teamName) throw new SessionError(`Nama tim kosong pada rank ${rank}.`, 400)
        if (!Number.isFinite(kills) || kills < 0 || kills > 100) throw new SessionError(`Jumlah kill tidak valid pada tim "${teamName}".`, 400)
        if (seenRanks.has(rank)) throw new SessionError(`Rank ${rank} muncul lebih dari satu kali.`, 400)
        seenRanks.add(rank)
        return { rank, teamName, kills }
      }).sort((a, b) => a.rank - b.rank)
      const names = new Set<string>()
      for (const row of cleaned) {
        const key = normalizeTeam(row.teamName)
        if (names.has(key)) throw new SessionError(`Tim "${row.teamName}" muncul lebih dari satu kali.`, 400)
        names.add(key)
      }
      const roster = await tx.select().from(teams).where(eq(teams.tournamentId, tournamentId))
      const existingResults = await tx.select({ teamName: results.teamName, timId: results.timId }).from(results).innerJoin(matches, eq(results.matchId, matches.id)).where(eq(matches.tournamentId, tournamentId))
      const linked = new Map<string, Set<string>>()
      for (const row of [...roster, ...existingResults]) {
        const name = 'name' in row ? row.name : row.teamName
        if (!row.timId) continue
        const key = normalizeTeam(name)
        const ids = linked.get(key) ?? new Set<string>()
        ids.add(row.timId)
        linked.set(key, ids)
      }
      const [old] = await tx.select().from(matches).where(and(eq(matches.tournamentId, tournamentId), eq(matches.matchNumber, matchNumber)))
      const before = old ? await tx.select().from(results).where(eq(results.matchId, old.id)).orderBy(asc(results.rank)) : null
      let saved = old
      if (old) await tx.delete(results).where(eq(results.matchId, old.id))
      else [saved] = await tx.insert(matches).values({ tournamentId, matchNumber, createdAt: new Date() }).returning()
      const inserted: Array<typeof results.$inferSelect> = []
      for (const row of cleaned) {
        const value = calculateResult(row)
        const candidates = linked.get(normalizeTeam(value.teamName))
        if (candidates && candidates.size > 1) throw new SessionError(`Identitas tim "${value.teamName}" ambigu; periksa backfill sebelum menyimpan.`, 409)
        const timId = candidates?.values().next().value ?? await ensureIdentity(tx, value.teamName)
        const [created] = await tx.insert(results).values({ id: newId(), matchId: saved.id, ...value, timId }).returning()
        inserted.push(created)
      }
      await tx.insert(matchLogs).values({ id: newId(), tournamentId, matchNumber, action: old ? 'UPDATE' : 'CREATE', actor: actorLabel(actor), before: before ? JSON.stringify(before.map(({ rank, teamName, kills }) => ({ rank, teamName, kills }))) : null, after: JSON.stringify(cleaned) })
      return { ...saved, results: inserted }
    })
    return NextResponse.json({ match }, { status: 201 })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('POST /api/matches error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan match.' }, { status: 500 })
  }
}
