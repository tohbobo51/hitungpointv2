import { NextRequest, NextResponse } from 'next/server'
import { getActor, actorLabel } from '@/lib/access'
import { softDeleteMatch } from '@/lib/match-service'
import { SessionError } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

/**
 * DELETE /api/matches/[matchNumber]?tournamentId=xxx
 * Hapus lunak — data hasil dipertahankan dan bisa dipulihkan admin.
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ matchNumber: string }> }) {
  const actor = await getActor(request)
  if (!actor) return NextResponse.json({ error: 'Akses ditolak. Silakan login sebagai admin atau masukkan kode akses panitia.' }, { status: 401 })
  try {
    const { matchNumber } = await params
    const num = Math.round(Number(matchNumber))
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
    if (!Number.isFinite(num) || num < 1 || num > 50) throw new SessionError('Nomor match tidak valid.', 400)
    if (!tournamentId) throw new SessionError('Turnamen belum dipilih.', 400)
    await softDeleteMatch(tournamentId, num, actorLabel(actor))
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('DELETE /api/matches/[matchNumber] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus match.' }, { status: 500 })
  }
}
