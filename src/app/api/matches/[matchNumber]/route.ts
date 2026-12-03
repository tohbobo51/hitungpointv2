import { NextRequest, NextResponse } from 'next/server'
import { and, asc, eq } from 'drizzle-orm'
import { getActor, actorLabel } from '@/lib/access'
import { lockEditableSession, matches, matchLogs, newId, results, sessionDb, SessionError } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ matchNumber: string }> }) {
  const actor = await getActor(request)
  if (!actor) return NextResponse.json({ error: 'Akses ditolak. Silakan login sebagai admin atau masukkan kode akses panitia.' }, { status: 401 })
  try {
    const { matchNumber } = await params
    const num = Math.round(Number(matchNumber))
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
    if (!Number.isFinite(num) || num < 1 || num > 50) throw new SessionError('Nomor match tidak valid.', 400)
    if (!tournamentId) throw new SessionError('Turnamen belum dipilih.', 400)
    await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, tournamentId)
      const [match] = await tx.select().from(matches).where(and(eq(matches.tournamentId, tournamentId), eq(matches.matchNumber, num)))
      if (!match) throw new SessionError(`Match ${num} tidak ditemukan.`, 404)
      const before = await tx.select().from(results).where(eq(results.matchId, match.id)).orderBy(asc(results.rank))
      await tx.insert(matchLogs).values({ id: newId(), tournamentId, matchNumber: num, action: 'DELETE', actor: actorLabel(actor), before: JSON.stringify(before.map(({ rank, teamName, kills }) => ({ rank, teamName, kills }))), after: null })
      await tx.delete(matches).where(eq(matches.id, match.id))
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('DELETE /api/matches/[matchNumber] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus match.' }, { status: 500 })
  }
}
