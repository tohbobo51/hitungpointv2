import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// DELETE /api/matches/[matchNumber]?tournamentId=xxx — hapus satu match (admin)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ matchNumber: string }> }
) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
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
    })
    if (!existing) {
      return NextResponse.json(
        { error: `Match ${num} tidak ditemukan.` },
        { status: 404 }
      )
    }

    await db.match.delete({ where: { id: existing.id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('DELETE /api/matches/[matchNumber] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus match.' }, { status: 500 })
  }
}
