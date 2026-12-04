import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { computeStandings, type MatchWithResults } from '@/lib/tournament'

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

    return NextResponse.json({
      standings,
      totalMatches: matches.length,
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
