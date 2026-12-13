import 'server-only'
import { and, asc, desc, eq, like, sql } from 'drizzle-orm'
import { identities, sessionDb, sessionResults, snapshots, tournaments } from '@/lib/session-db'

const SEARCH_PAGE_SIZE = 10
export const HISTORY_PAGE_SIZE = 20

export function normalizeSearch(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 100)
}

export function parsePage(value?: string) {
  const page = Number(value)
  return Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1
}

const currentSnapshot = sql`${snapshots.version} = (select max(s."version") from "SessionSnapshot" s where s."tournamentId" = ${tournaments.id})`
const finished = and(eq(tournaments.status, 'SELESAI'), currentSnapshot)
const totals = {
  sessions: sql<number>`count(*)`.mapWith(Number),
  championships: sql<number>`count(*) filter (where ${sessionResults.position} = 1)`.mapWith(Number),
  topThree: sql<number>`count(*) filter (where ${sessionResults.position} <= 3)`.mapWith(Number),
  bestPosition: sql<number>`min(${sessionResults.position})`.mapWith(Number),
  placementPoints: sql<number>`coalesce(sum(${sessionResults.placementPoints}), 0)`.mapWith(Number),
  kills: sql<number>`coalesce(sum(${sessionResults.kills}), 0)`.mapWith(Number),
}

export async function searchTeams(query: string, page: number) {
  const normalized = normalizeSearch(query)
  if (!normalized) return { teams: [], hasMore: false }
  const escaped = normalized.replace(/[\\%_]/g, '\\$&')
  const rows = await sessionDb.select({ id: identities.id, name: identities.name, ...totals })
    .from(identities)
    .innerJoin(sessionResults, eq(sessionResults.timId, identities.id))
    .innerJoin(snapshots, eq(snapshots.id, sessionResults.snapshotId))
    .innerJoin(tournaments, eq(tournaments.id, snapshots.tournamentId))
    .where(and(finished, like(identities.normalizedName, `%${escaped}%`)))
    .groupBy(identities.id, identities.name, identities.normalizedName)
    .orderBy(asc(identities.normalizedName), asc(identities.id))
    .limit(SEARCH_PAGE_SIZE + 1).offset((page - 1) * SEARCH_PAGE_SIZE)
  const teams = await Promise.all(rows.slice(0, SEARCH_PAGE_SIZE).map(async (team) => ({ ...team, history: await getTeamHistory(team.id, 5, 0) })))
  return { teams, hasMore: rows.length > SEARCH_PAGE_SIZE }
}

async function getTeamHistory(id: string, limit: number, offset: number) {
  return sessionDb.select({
    tournamentId: tournaments.id, tournamentName: snapshots.tournamentName,
    startedAt: tournaments.startedAt, createdAt: tournaments.createdAt, closedAt: snapshots.closedAt,
    position: sessionResults.position, totalPoints: sessionResults.totalPoints,
    placementPoints: sessionResults.placementPoints, kills: sessionResults.kills,
  }).from(sessionResults)
    .innerJoin(snapshots, eq(snapshots.id, sessionResults.snapshotId))
    .innerJoin(tournaments, eq(tournaments.id, snapshots.tournamentId))
    .where(and(finished, eq(sessionResults.timId, id)))
    .orderBy(desc(snapshots.closedAt), desc(tournaments.id))
    .limit(limit).offset(offset)
}

export async function getTeamProfile(id: string, page: number) {
  if (!id || id.length > 128) return null
  const [team] = await sessionDb.select({ id: identities.id, name: identities.name }).from(identities).where(eq(identities.id, id)).limit(1)
  if (!team) return null
  const [summary] = await sessionDb.select(totals).from(sessionResults)
    .innerJoin(snapshots, eq(snapshots.id, sessionResults.snapshotId))
    .innerJoin(tournaments, eq(tournaments.id, snapshots.tournamentId))
    .where(and(finished, eq(sessionResults.timId, id)))
  const history = await getTeamHistory(id, HISTORY_PAGE_SIZE + 1, (page - 1) * HISTORY_PAGE_SIZE)
  return { ...team, ...summary, history: history.slice(0, HISTORY_PAGE_SIZE), hasMore: history.length > HISTORY_PAGE_SIZE }
}

export type TeamSummary = { id: string; name: string; sessions: number; championships: number; topThree: number; bestPosition: number | null; placementPoints: number; kills: number }
export type TeamHistoryRow = Awaited<ReturnType<typeof getTeamHistory>>[number]
