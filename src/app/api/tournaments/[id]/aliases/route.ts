import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

// GET /api/tournaments/[id]/aliases — daftar alias nama tim satu seri (admin)
export async function GET(_request: NextRequest, context: RouteContext) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  const { id } = await context.params
  try {
    const aliases = await db.teamAlias.findMany({
      where: { tournamentId: id },
      orderBy: { alias: 'asc' },
      select: { id: true, alias: true, officialName: true },
    })
    return NextResponse.json({ aliases })
  } catch (error) {
    console.error('GET /api/tournaments/[id]/aliases error:', error)
    return NextResponse.json({ error: 'Gagal memuat alias.' }, { status: 500 })
  }
}

// PUT /api/tournaments/[id]/aliases — ganti seluruh daftar alias seri (admin)
export async function PUT(request: NextRequest, context: RouteContext) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }
  const { id } = await context.params
  try {
    const body = await request.json()
    const rawList: unknown[] = Array.isArray(body?.aliases) ? body.aliases : []

    const tournament = await db.tournament.findUnique({ where: { id } })
    if (!tournament) {
      return NextResponse.json({ error: 'Seri tidak ditemukan.' }, { status: 404 })
    }

    const seen = new Set<string>()
    const cleaned: Array<{ alias: string; officialName: string }> = []
    for (const raw of rawList) {
      const rec = (raw ?? {}) as Record<string, unknown>
      const alias = String(rec.alias ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      const officialName = String(rec.officialName ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!alias || !officialName) continue
      const key = alias.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      cleaned.push({ alias, officialName })
      if (cleaned.length >= 100) break
    }

    await db.$transaction([
      db.teamAlias.deleteMany({ where: { tournamentId: id } }),
      ...cleaned.map((a) =>
        db.teamAlias.create({ data: { tournamentId: id, alias: a.alias, officialName: a.officialName } })
      ),
    ])

    const aliases = await db.teamAlias.findMany({
      where: { tournamentId: id },
      orderBy: { alias: 'asc' },
      select: { id: true, alias: true, officialName: true },
    })
    return NextResponse.json({ aliases })
  } catch (error) {
    console.error('PUT /api/tournaments/[id]/aliases error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan alias.' }, { status: 500 })
  }
}
