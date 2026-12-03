import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

// GET /api/tournaments/[id]/teams — daftar tim resmi (roster) satu seri
export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params
  try {
    const teams = await db.team.findMany({
      where: { tournamentId: id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    })
    return NextResponse.json({ teams })
  } catch (error) {
    console.error('GET /api/tournaments/[id]/teams error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat daftar tim.' },
      { status: 500 }
    )
  }
}

// PUT /api/tournaments/[id]/teams — ganti seluruh roster seri (admin)
export async function PUT(request: NextRequest, context: RouteContext) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }

  const { id } = await context.params
  try {
    const body = await request.json()
    const rawNames: unknown[] = Array.isArray(body?.names) ? body.names : []

    const tournament = await db.tournament.findUnique({ where: { id } })
    if (!tournament) {
      return NextResponse.json({ error: 'Seri tidak ditemukan.' }, { status: 404 })
    }

    // Bersihkan, dedupe (case-insensitive), batasi jumlah
    const seen = new Set<string>()
    const names: string[] = []
    for (const raw of rawNames) {
      const name = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!name) continue
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      names.push(name)
      if (names.length >= 50) break
    }

    await db.$transaction([
      db.team.deleteMany({ where: { tournamentId: id } }),
      ...names.map((name) =>
        db.team.create({ data: { tournamentId: id, name } })
      ),
    ])

    const teams = await db.team.findMany({
      where: { tournamentId: id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    })
    return NextResponse.json({ teams })
  } catch (error) {
    console.error('PUT /api/tournaments/[id]/teams error:', error)
    return NextResponse.json(
      { error: 'Gagal menyimpan daftar tim.' },
      { status: 500 }
    )
  }
}
