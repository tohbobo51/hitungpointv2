import { NextRequest, NextResponse } from 'next/server'
import { asc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { ensureIdentity, lockEditableSession, newId, normalizeTeam, sessionDb, SessionError, teams } from '@/lib/session-db'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params
  try {
    const found = await db.team.findMany({ where: { tournamentId: id }, orderBy: { name: 'asc' }, select: { id: true, name: true } })
    return NextResponse.json({ teams: found })
  } catch (error) {
    console.error('GET /api/tournaments/[id]/teams error:', error)
    return NextResponse.json({ error: 'Gagal memuat daftar tim.' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  if (!await getAdminSession()) return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  const { id } = await context.params
  try {
    const body = await request.json()
    const rawNames: unknown[] = Array.isArray(body?.names) ? body.names : []
    const seen = new Set<string>()
    const names: string[] = []
    for (const raw of rawNames) {
      const name = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
      const key = normalizeTeam(name)
      if (!name || seen.has(key)) continue
      seen.add(key)
      names.push(name)
      if (names.length >= 50) break
    }
    const found = await sessionDb.transaction(async (tx) => {
      await lockEditableSession(tx, id)
      const previous = await tx.select().from(teams).where(eq(teams.tournamentId, id))
      const existing = new Map(previous.map((team) => [normalizeTeam(team.name), team.timId]))
      await tx.delete(teams).where(eq(teams.tournamentId, id))
      for (const name of names) {
        const key = normalizeTeam(name)
        const timId = existing.has(key) ? existing.get(key) ?? null : await ensureIdentity(tx, name)
        await tx.insert(teams).values({ id: newId(), tournamentId: id, name, timId })
      }
      return tx.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.tournamentId, id)).orderBy(asc(teams.name))
    })
    return NextResponse.json({ teams: found })
  } catch (error) {
    if (error instanceof SessionError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('PUT /api/tournaments/[id]/teams error:', error)
    return NextResponse.json({ error: 'Gagal menyimpan daftar tim.' }, { status: 500 })
  }
}
