import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/tournaments — daftar semua turnamen + jumlah match
export async function GET() {
  try {
    const tournaments = await db.tournament.findMany({
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { matches: { where: { deletedAt: null } } } } },
    })
    return NextResponse.json({ tournaments })
  } catch (error) {
    console.error('GET /api/tournaments error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat daftar turnamen.' },
      { status: 500 }
    )
  }
}

// POST /api/tournaments — buat satu atau banyak turnamen sekaligus (admin)
export async function POST(request: NextRequest) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const names: string[] = (Array.isArray(body?.names) ? body.names : [])
      .map((n: unknown) => String(n ?? '').trim().replace(/\s+/g, ' '))
      .filter((n: string) => n.length > 0)
      .slice(0, 50)

    if (names.length === 0) {
      return NextResponse.json(
        { error: 'Minimal 1 nama turnamen.' },
        { status: 400 }
      )
    }
    for (const n of names) {
      if (n.length > 60) {
        return NextResponse.json(
          { error: `Nama terlalu panjang (maks 60 karakter): "${n}"` },
          { status: 400 }
        )
      }
    }

    // Skip nama duplikat (di input maupun di DB)
    const unique = Array.from(new Set(names))
    const existing = await db.tournament.findMany({
      where: { name: { in: unique } },
      select: { name: true },
    })
    const existingSet = new Set(existing.map((t) => t.name))
    const toCreate = unique.filter((n) => !existingSet.has(n))

    const created: Array<{ id: string; name: string; createdAt: Date }> = []
    for (const name of toCreate) {
      created.push(await db.tournament.create({ data: { name } }))
    }

    return NextResponse.json(
      {
        created,
        skipped: unique.filter((n) => existingSet.has(n)),
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('POST /api/tournaments error:', error)
    return NextResponse.json(
      { error: 'Gagal membuat turnamen.' },
      { status: 500 }
    )
  }
}
