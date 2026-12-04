import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { sessionDb, teams } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

// GET /api/backup?tournamentId=xxx — ekspor seluruh data satu seri ke JSON (admin)
export async function GET(request: NextRequest) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }

  try {
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
    if (!tournamentId) {
      return NextResponse.json({ error: 'Turnamen belum dipilih.' }, { status: 400 })
    }
    const tournament = await db.tournament.findUnique({ where: { id: tournamentId } })
    if (!tournament) {
      return NextResponse.json({ error: 'Seri tidak ditemukan.' }, { status: 404 })
    }

    const [matches, teamRows, aliases, logs] = await Promise.all([
      db.match.findMany({
        where: { tournamentId },
        orderBy: { matchNumber: 'asc' },
        include: { results: { orderBy: { rank: 'asc' } } },
      }),
      sessionDb.select().from(teams).where(eq(teams.tournamentId, tournamentId)),
      db.teamAlias.findMany({ where: { tournamentId }, orderBy: { alias: 'asc' } }),
      db.matchLog.findMany({ where: { tournamentId }, orderBy: { createdAt: 'asc' } }),
    ])

    const payload = {
      app: 'Booyah Royale Scoring',
      version: 1,
      exportedAt: new Date().toISOString(),
      tournament: { id: tournament.id, name: tournament.name, createdAt: tournament.createdAt },
      teams: teamRows.map((t) => ({ name: t.name, players: t.players ?? [] })),
      aliases: aliases.map((a) => ({ alias: a.alias, officialName: a.officialName })),
      matches: matches.map((m) => ({
        matchNumber: m.matchNumber,
        createdAt: m.createdAt,
        results: m.results.map((r) => ({
          rank: r.rank,
          teamName: r.teamName,
          kills: r.kills,
          placementPoint: r.placementPoint,
          killPoint: r.killPoint,
          totalPoint: r.totalPoint,
        })),
      })),
      logs: logs.map((l) => ({
        matchNumber: l.matchNumber,
        action: l.action,
        actor: l.actor,
        before: l.before ? JSON.parse(l.before) : null,
        after: l.after ? JSON.parse(l.after) : null,
        createdAt: l.createdAt,
      })),
    }

    const slug = tournament.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    const date = new Date().toISOString().slice(0, 10)

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="backup-${slug}-${date}.json"`,
      },
    })
  } catch (error) {
    console.error('GET /api/backup error:', error)
    return NextResponse.json({ error: 'Gagal membuat backup.' }, { status: 500 })
  }
}
