import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// PATCH /api/tournaments/[id] — ganti nama turnamen (admin)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  }

  try {
    const { id } = await params
    const body = await request.json()
    const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
    if (!name) {
      return NextResponse.json({ error: 'Nama tidak boleh kosong.' }, { status: 400 })
    }

    const dup = await db.tournament.findUnique({ where: { name } })
    if (dup && dup.id !== id) {
      return NextResponse.json(
        { error: `Nama "${name}" sudah dipakai turnamen lain.` },
        { status: 409 }
      )
    }

    const t = await db.tournament.update({ where: { id }, data: { name } })
    return NextResponse.json({ tournament: t })
  } catch (error) {
    console.error('PATCH /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal mengganti nama.' }, { status: 500 })
  }
}

// DELETE /api/tournaments/[id] — hapus turnamen + seluruh match-nya (admin)
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  }

  try {
    const { id } = await params
    const existing = await db.tournament.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: 'Turnamen tidak ditemukan.' }, { status: 404 })
    }
    await db.tournament.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('DELETE /api/tournaments/[id] error:', error)
    return NextResponse.json({ error: 'Gagal menghapus turnamen.' }, { status: 500 })
  }
}
