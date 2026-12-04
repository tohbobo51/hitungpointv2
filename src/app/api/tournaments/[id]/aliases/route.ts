import { NextRequest, NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { aliases, lockEditableSession, newId, normalizeTeam, sessionDb, SessionError } from '@/lib/session-db'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(_request: NextRequest, context: RouteContext) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const { id } = await context.params
  try {
    const found = await db.teamAlias.findMany({ where: { tournamentId: id }, orderBy: { alias: 'asc' }, select: { id: true, alias: true, officialName: true, source: true } })
    return NextResponse.json({ aliases: found })
  } catch (error) {
    console.error('GET /api/tournaments/[id]/aliases error:', error)
    return NextResponse.json({ error: 'Gagal memuat alias.' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const { id } = await context.params
  try {
    const body = await request.json()
    const rawList: unknown[] = Array.isArray(body?.aliases) ? body.aliases : []
    const seen = new Set<string>()
    const cleaned: Array<{ alias: string; officialName: string }> = []
    for (const raw of rawList) {
      const rec = (raw ?? {}) as Record<string, unknown>
      const alias = String(rec.alias ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      const officialName = String(rec.officialName ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      const key = normalizeTeam(alias)
      if (!alias || !officialName || seen.has(key)) continue
      seen.add(key)
      cleaned.push({ alias, officialName })
      if (cleaned.length >= 100) break
    }
    const found = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      // Sumber alias dipertahankan: 'otomatis' tetap otomatis bila nilainya sama
      const previous = await tx.select().from(aliases).where(eq(aliases.tournamentId, id))
      const sourceMap = new Map(
        previous.map((a) => [`${a.alias.trim().toLowerCase()}|${a.officialName.trim().toLowerCase()}`, a.source])
      )
      await tx.delete(aliases).where(eq(aliases.tournamentId, id))
      if (cleaned.length) {
        await tx.insert(aliases).values(
          cleaned.map((a) => ({
            id: newId(),
            tournamentId: id,
            alias: a.alias,
            officialName: a.officialName,
            source: sourceMap.get(`${a.alias.toLowerCase()}|${a.officialName.toLowerCase()}`) ?? 'manual',
          }))
        )
      }
      return tx
        .select({ id: aliases.id, alias: aliases.alias, officialName: aliases.officialName, source: aliases.source })
        .from(aliases)
        .where(eq(aliases.tournamentId, id))
        .orderBy(asc(aliases.alias))
    })
    return NextResponse.json({ aliases: found })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('PUT /api/tournaments/[id]/aliases error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan alias.' }, { status: 500 })
  }
}
