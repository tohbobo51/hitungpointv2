import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getAdminSession } from '@/lib/auth'
import { lockEditableSession, sessionDb, SessionError, snapshots, tournaments } from '@/lib/session-db'

export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  try {
    const { id } = await params
    const body = await request.json()
    const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
    if (!name) throw new SessionError('Nama tidak boleh kosong.', 400)
    const tournament = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const [dup] = await tx.select().from(tournaments).where(eq(tournaments.name, name))
      if (dup && dup.id !== id) throw new SessionError(`Nama "${name}" sudah dipakai turnamen lain.`, 409)
      const [updated] = await tx.update(tournaments).set({ name }).where(eq(tournaments.id, id)).returning()
      return updated
    })
    return NextResponse.json({ tournament })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('PATCH /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal mengganti nama.' }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  try {
    const { id } = await params
    await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const [previousSnapshot] = await tx.select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.tournamentId, id)).limit(1)
      if (previousSnapshot) throw new SessionError('Sesi yang pernah ditutup tidak dapat dihapus karena memiliki arsip.', 409)
      await tx.delete(tournaments).where(eq(tournaments.id, id))
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('DELETE /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus turnamen.' }, { status: 500 })
  }
}
