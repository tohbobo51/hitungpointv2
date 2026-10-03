import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { computeStandings, type MatchWithResults } from '@/lib/tournament'

// GET /api/standings — klasemen akumulasi seluruh match (untuk halaman publik)
export async function GET() {
  try {
    const matches = await db.match.findMany({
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
      updatedAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error('GET /api/standings error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat klasemen.' },
      { status: 500 }
    )
  }
}
