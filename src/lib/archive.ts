import 'server-only'
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm'
import { sessionDb, sessionResults, snapshots, tournaments } from '@/lib/session-db'
import type { MatchWithResults, StandingRow } from '@/lib/tournament'

const PAGE_SIZE = 12

export function formatArchiveDate(date: Date) {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(date) + ' WIB'
}

function parseCursor(value?: string) {
  if (!value || value.length > 512) return null
  try {
    const [dateString, id] = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    const date = new Date(dateString)
    if (typeof id !== 'string' || !id || id.length > 128 || Number.isNaN(date.getTime()) || date.toISOString() !== dateString) return null
    return { date, id }
  } catch {
    return null
  }
}

export async function listArchivedSessions(cursor?: string) {
  const boundary = parseCursor(cursor)
  const rows = await sessionDb.select().from(tournaments).where(and(
    eq(tournaments.status, 'SELESAI'),
    boundary ? or(lt(tournaments.closedAt, boundary.date), and(eq(tournaments.closedAt, boundary.date), lt(tournaments.id, boundary.id))) : undefined,
  )).orderBy(desc(tournaments.closedAt), desc(tournaments.id)).limit(PAGE_SIZE + 1)
  const page = rows.slice(0, PAGE_SIZE)
  if (!page.length) return { sessions: [], nextCursor: null }

  const versions = await sessionDb.select().from(snapshots).where(inArray(snapshots.tournamentId, page.map((s) => s.id))).orderBy(desc(snapshots.version))
  const latest = new Map<string, typeof versions[number]>()
  for (const snapshot of versions) if (!latest.has(snapshot.tournamentId)) latest.set(snapshot.tournamentId, snapshot)
  const snapshotIds = Array.from(latest.values(), (snapshot) => snapshot.id)
  const results = snapshotIds.length ? await sessionDb.select().from(sessionResults).where(and(inArray(sessionResults.snapshotId, snapshotIds), lt(sessionResults.position, 4))).orderBy(sessionResults.position) : []
  const last = page[page.length - 1]
  return {
    sessions: page.map((session) => ({ ...session, snapshot: latest.get(session.id), podium: results.filter((result) => result.snapshotId === latest.get(session.id)?.id) })),
    nextCursor: rows.length > PAGE_SIZE && last.closedAt ? Buffer.from(JSON.stringify([last.closedAt.toISOString(), last.id])).toString('base64url') : null,
  }
}

export async function getArchivedSession(id: string) {
  const [session] = await sessionDb.select().from(tournaments).where(eq(tournaments.id, id)).limit(1)
  if (!session) return null
  if (session.status !== 'SELESAI') return { session, snapshot: null, standings: [], matches: [] }
  const [snapshot] = await sessionDb.select().from(snapshots).where(eq(snapshots.tournamentId, id)).orderBy(desc(snapshots.version)).limit(1)
  if (!snapshot) return { session, snapshot: null, standings: [], matches: [] }
  const rows = await sessionDb.select().from(sessionResults).where(eq(sessionResults.snapshotId, snapshot.id)).orderBy(sessionResults.position)
  const standings: StandingRow[] = rows.map(({ position, teamName, matchesPlayed, kills, placementPoints, killPoints, totalPoints, bestRank, wins }) => ({ position, teamName, matchesPlayed, kills, placementPoints, killPoints, totalPoints, bestRank, wins }))
  return { session, snapshot, standings, matches: snapshot.matches as MatchWithResults[] }
}
