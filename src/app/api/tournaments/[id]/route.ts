import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getAdminSession } from '@/lib/auth'
import { lockEditableSession, sessionDb, SessionError, snapshots, tournaments } from '@/lib/session-db'
import { normalizeRushConfig } from '@/lib/champion-rush'

export const dynamic = 'force-dynamic'

// GET /api/tournaments/[id] — detail satu seri (termasuk konfigurasi Champion Rush)
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  try {
    const { id } = await params
    const [tournament] = await sessionDb.select().from(tournaments).where(eq(tournaments.id, id))
    if (!tournament) return NextResponse.json({ error: 'Seri tidak ditemukan.' }, { status: 404 })
    return NextResponse.json({ tournament })
  } catch (error) {
    console.error('GET /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal memuat seri.' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  try {
    const { id } = await params
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') throw new SessionError('Body tidak valid.', 400)

    const hasName = body?.name !== undefined
    const hasRush = body?.rushPoint !== undefined || body?.rushMaxMatch !== undefined
    if (!hasName && !hasRush) throw new SessionError('Tidak ada perubahan yang dikirim.', 400)

    const tournament = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const [current] = await tx.select().from(tournaments).where(eq(tournaments.id, id))
      if (!current) throw new SessionError('Seri tidak ditemukan.', 404)

      const set: { name?: string; rushPoint?: number; rushMaxMatch?: number } = {}
      if (hasName) {
        const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
        if (!name) throw new SessionError('Nama tidak boleh kosong.', 400)
        const [dup] = await tx.select().from(tournaments).where(eq(tournaments.name, name))
        if (dup && dup.id !== id) throw new SessionError(`Nama "${name}" sudah dipakai turnamen lain.`, 409)
        set.name = name
      }
      if (hasRush) {
        // Gabungkan dengan nilai lama supaya update sebagian tidak mereset field lain
        const cfg = normalizeRushConfig({
          rushPoint: body?.rushPoint !== undefined ? body.rushPoint : current.rushPoint,
          rushMaxMatch: body?.rushMaxMatch !== undefined ? body.rushMaxMatch : current.rushMaxMatch,
        })
        set.rushPoint = cfg.rushPoint
        set.rushMaxMatch = cfg.rushMaxMatch
      }

      const [updated] = await tx.update(tournaments).set(set).where(eq(tournaments.id, id)).returning()
      return updated
    })
    return NextResponse.json({ tournament })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('PATCH /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal memperbarui seri.' }, { status: 500 })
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
