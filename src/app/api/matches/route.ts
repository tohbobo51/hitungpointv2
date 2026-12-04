import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getActor, actorLabel } from '@/lib/access'
import { saveMatch, type SaveMatchInput } from '@/lib/match-service'
import { SessionError } from '@/lib/session-db'
import type { RawTeamResult } from '@/lib/tournament'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? undefined
    // Match terhapus (soft delete) hanya terlihat oleh admin/panitia yang minta
    const wantDeleted = request.nextUrl.searchParams.get('includeDeleted') === '1'
    const actor = wantDeleted ? await getActor(request) : null
    const includeDeleted = Boolean(wantDeleted && actor)
    const found = await db.match.findMany({
      where: {
        ...(tournamentId ? { tournamentId } : {}),
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
      orderBy: { matchNumber: 'asc' },
      include: { results: { orderBy: { rank: 'asc' } } },
    })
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
    const input: SaveMatchInput = {
      tournamentId: String(body?.tournamentId ?? ''),
      matchNumber: Math.round(Number(body?.matchNumber)),
      results: (Array.isArray(body?.results) ? body.results : []) as RawTeamResult[],
      actor: actorLabel(actor),
      confirmDuplicate: body?.confirmDuplicate === true,
    }
    const output = await saveMatch(input)
    return NextResponse.json({ match: output.match, learned: output.learned, duplicateOf: output.duplicateOf }, { status: 201 })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('POST /api/matches error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan match.' }, { status: 500 })
  }
}
