import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// DELETE /api/matches/[matchNumber] — hapus satu match
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ matchNumber: string }> }
) {
  try {
    const { matchNumber } = await params
    const num = Math.round(Number(matchNumber))
    if (!Number.isFinite(num)) {
      return NextResponse.json(
        { error: 'Nomor match tidak valid.' },
        { status: 400 }
      )
    }

    const existing = await db.match.findUnique({ where: { matchNumber: num } })
    if (!existing) {
      return NextResponse.json(
        { error: `Match ${num} tidak ditemukan.` },
        { status: 404 }
      )
    }

    await db.match.delete({ where: { matchNumber: num } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('DELETE /api/matches/[matchNumber] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus match.' }, { status: 500 })
  }
}
