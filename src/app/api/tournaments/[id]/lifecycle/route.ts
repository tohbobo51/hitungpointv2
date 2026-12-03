import { NextRequest, NextResponse } from 'next/server'
import { asc, desc, eq, inArray } from 'drizzle-orm'
import { getAdminSession } from '@/lib/auth'
import { computeStandings } from '@/lib/tournament'
import { audits, lockSession, matches, newId, normalizeTeam, results, sessionDb, SessionError, sessionResults, snapshots, tournaments } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdminSession()
  if (!admin) return NextResponse.json({ error: 'Hanya admin yang dapat mengubah status sesi.' }, { status: 401 })
  try {
    const { id } = await params
    const body = await request.json()
    const action = body?.action
    if (!['start', 'close', 'reopen'].includes(action)) throw new SessionError('Tindakan sesi tidak valid.', 400)
    const actor = `admin:${admin.email}`
    const outcome = await sessionDb.transaction(async (tx) => {
      const session = await lockSession(tx, id)
      if (action === 'start') {
        if (session.status !== 'AKAN_DATANG') throw new SessionError('Hanya sesi terjadwal yang dapat dimulai.', 409)
        const now = new Date()
        await tx.update(tournaments).set({ status: 'BERLANGSUNG', startedAt: now }).where(eq(tournaments.id, id))
        await tx.insert(audits).values({ id: newId(), tournamentId: id, action: 'START', actor })
        return { status: 'BERLANGSUNG' }
      }
      if (action === 'reopen') {
        if (session.status !== 'SELESAI') throw new SessionError('Hanya sesi selesai yang dapat dibuka kembali.', 409)
        const now = new Date()
        await tx.update(tournaments).set({ status: 'BERLANGSUNG', reopenedAt: now, reopenedBy: actor, closedAt: null }).where(eq(tournaments.id, id))
        await tx.insert(audits).values({ id: newId(), tournamentId: id, action: 'REOPEN', actor })
        return { status: 'BERLANGSUNG' }
      }
      if (session.status === 'SELESAI') return { status: 'SELESAI', alreadyClosed: true }
      if (session.status !== 'BERLANGSUNG') throw new SessionError('Mulai sesi sebelum menutupnya.', 409)
      const matchRows = await tx.select().from(matches).where(eq(matches.tournamentId, id)).orderBy(asc(matches.matchNumber))
      if (!matchRows.length) throw new SessionError('Sesi belum memiliki match; tambahkan hasil sebelum menutup.', 409)
      const resultRows = await tx.select().from(results).where(inArray(results.matchId, matchRows.map((m) => m.id))).orderBy(asc(results.rank))
      if (!resultRows.length || matchRows.some((match) => !resultRows.some((row) => row.matchId === match.id))) throw new SessionError('Setiap match harus memiliki hasil sebelum sesi ditutup.', 409)
      const identityByName = new Map<string, string>()
      const nameByIdentity = new Map<string, string>()
      for (const row of resultRows) {
        const name = normalizeTeam(row.teamName)
        if (!row.timId) throw new SessionError(`Identitas tim "${row.teamName}" belum terhubung. Jalankan pemeriksaan backfill atau koreksi match terlebih dahulu.`, 409)
        if ((identityByName.has(name) && identityByName.get(name) !== row.timId) || (nameByIdentity.has(row.timId) && nameByIdentity.get(row.timId) !== name)) throw new SessionError(`Identitas tim "${row.teamName}" ambigu. Koreksi hasil sebelum menutup sesi.`, 409)
        identityByName.set(name, row.timId)
        nameByIdentity.set(row.timId, name)
      }
      for (const match of matchRows) {
        const ids = resultRows.filter((row) => row.matchId === match.id).map((row) => row.timId)
        if (new Set(ids).size !== ids.length) throw new SessionError(`Ada tim duplikat pada match ${match.matchNumber}.`, 409)
      }
      const frozenMatches = matchRows.map((match) => ({ ...match, createdAt: match.createdAt.toISOString(), results: resultRows.filter((row) => row.matchId === match.id) }))
      const standings = computeStandings(frozenMatches)
      const [lastSnapshot] = await tx.select({ version: snapshots.version }).from(snapshots).where(eq(snapshots.tournamentId, id)).orderBy(desc(snapshots.version)).limit(1)
      const snapshotId = newId()
      const now = new Date()
      await tx.insert(snapshots).values({ id: snapshotId, tournamentId: id, tournamentName: session.name, version: (lastSnapshot?.version ?? 0) + 1, matches: frozenMatches, closedAt: now, closedBy: actor })
      await tx.insert(sessionResults).values(standings.map((row) => ({ id: newId(), snapshotId, timId: identityByName.get(normalizeTeam(row.teamName))!, ...row })))
      await tx.update(tournaments).set({ status: 'SELESAI', closedAt: now }).where(eq(tournaments.id, id))
      await tx.insert(audits).values({ id: newId(), tournamentId: id, action: 'CLOSE', actor })
      return { status: 'SELESAI', snapshotId }
    })
    return NextResponse.json(outcome)
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('POST /api/tournaments/[id]/lifecycle error:', error)
    return NextResponse.json({ error: 'Gagal mengubah status sesi.' }, { status: 500 })
  }
}
