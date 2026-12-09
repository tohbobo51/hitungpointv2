import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { computeStandings, type MatchWithResults } from '@/lib/tournament'
import { computeChampionRush, normalizeRushConfig, type RushState } from '@/lib/champion-rush'
import { sessionDb, tournaments } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

// GET /api/standings?tournamentId=xxx — klasemen akumulasi (untuk halaman publik)
export async function GET(request: NextRequest) {
  try {
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? undefined
    const matches = await db.match.findMany({
      where: tournamentId ? { tournamentId, deletedAt: null } : { deletedAt: null },
      orderBy: { matchNumber: 'asc' },
      include: { results: { orderBy: { rank: 'asc' } } },
    })

    const serialized: MatchWithResults[] = matches.map((m) => ({
      id: m.id,
      matchNumber: m.matchNumber,
      createdAt: m.createdAt.toISOString(),
      results: m.results.map((r) => ({
        rank: r.rank,
        teamName: r.teamName,
        kills: r.kills,
        placementPoint: r.placementPoint,
        killPoint: r.killPoint,
        totalPoint: r.totalPoint,
      })),
    }))

    const standings = computeStandings(serialized)

    // Status Champion Rush hanya bila seri spesifik diminta (konfigurasi per seri)
    let rush: RushState = { enabled: false, threshold: 0, cap: 0, champion: null, contenders: [], matchesPlayed: serialized.length }
    if (tournamentId) {
      const [tournament] = await sessionDb
        .select({ rushPoint: tournaments.rushPoint, rushMaxMatch: tournaments.rushMaxMatch })
        .from(tournaments)
        .where(eq(tournaments.id, tournamentId))
      rush = computeChampionRush(serialized, normalizeRushConfig(tournament ?? {}), standings)
    }

    return NextResponse.json({
      standings,
      totalMatches: matches.length,
      rush,
      // Waktu data terakhir berubah = createdAt match terbaru (null jika kosong)
      updatedAt: matches.length > 0 ? matches[matches.length - 1].createdAt.toISOString() : null,
    })
  } catch (error) {
    console.error('GET /api/standings error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat klasemen.' },
      { status: 500 }
    )
  }
}
