import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getActor, actorLabel } from '@/lib/access'

export const dynamic = 'force-dynamic'

// DELETE /api/matches/[matchNumber]?tournamentId=xxx — hapus satu match (admin ATAU panitia berkode akses)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ matchNumber: string }> }
) {
  const actor = await getActor(request)
  if (!actor) {
    return NextResponse.json(
      { error: 'Akses ditolak. Silakan login sebagai admin atau masukkan kode akses panitia.' },
      { status: 401 }
    )
  }

  try {
    const { matchNumber } = await params
    const num = Math.round(Number(matchNumber))
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
    if (!Number.isFinite(num)) {
      return NextResponse.json(
        { error: 'Nomor match tidak valid.' },
        { status: 400 }
      )
    }
    if (!tournamentId) {
      return NextResponse.json(
        { error: 'Turnamen belum dipilih.' },
        { status: 400 }
      )
    }

    const existing = await db.match.findUnique({
      where: { tournamentId_matchNumber: { tournamentId, matchNumber: num } },
      include: { results: { orderBy: { rank: 'asc' } } },
    })
    if (!existing) {
      return NextResponse.json(
        { error: `Match ${num} tidak ditemukan.` },
        { status: 404 }
      )
    }

    // Snapshot untuk riwayat versi sebelum dihapus
    const snap = existing.results.map((r) => ({
      rank: r.rank,
      teamName: r.teamName,
      kills: r.kills,
    }))
    await db.matchLog.create({
      data: {
        tournamentId,
        matchNumber: num,
        action: 'DELETE',
        actor: actorLabel(actor),
        before: JSON.stringify(snap),
        after: null,
      },
    })

    await db.match.delete({ where: { id: existing.id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('DELETE /api/matches/[matchNumber] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus match.' }, { status: 500 })
  }
}
