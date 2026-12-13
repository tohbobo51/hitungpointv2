import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { computeStandings, type MatchWithResults } from '@/lib/tournament'
import { buildShareText, buildWhatsAppUrl } from '@/lib/share-text'

export const dynamic = 'force-dynamic'

/**
 * GET /api/share?t=<tournamentId> — tombol "📤 Bagikan ke WhatsApp" di bot.
 * URL tombolnya pendek (aman untuk inline keyboard Telegram); route ini
 * menyusun teks juara 1-3 + total poin + link sesi dengan builder yang
 * SAMA dengan web (src/lib/share-text.ts), lalu melempar pembaca ke
 * wa.me/?text=... siap kirim ke grup.
 */
export async function GET(request: NextRequest) {
  const tournamentId = request.nextUrl.searchParams.get('t') ?? ''
  if (!tournamentId) {
    return new NextResponse('Parameter t (tournamentId) wajib.', { status: 400 })
  }

  let tournamentName = 'Turnamen'
  try {
    const t = await db.tournament.findUnique({ where: { id: tournamentId }, select: { name: true } })
    if (!t) return new NextResponse('Seri tidak ditemukan.', { status: 404 })
    tournamentName = t.name
  } catch (error) {
    console.error('GET /api/share error (lookup):', error)
    return new NextResponse('Gagal memuat seri.', { status: 500 })
  }

  try {
    const matches = await db.match.findMany({
      where: { tournamentId, deletedAt: null },
      orderBy: { matchNumber: 'asc' },
      include: { results: { orderBy: { rank: 'asc' } } },
    })
    const serialized: MatchWithResults[] = matches.map((m) => ({
      id: m.id,
      matchNumber: m.matchNumber,
      createdAt: m.createdAt.toISOString(),
      results: m.results.map((r) => ({
        rank: r.rank,
        teamName: r.teamName,
        kills: r.kills,
        placementPoint: r.placementPoint,
        killPoint: r.killPoint,
        totalPoint: r.totalPoint,
      })),
    }))
    const standings = computeStandings(serialized)
    const origin = new URL(request.url).origin
    const sessionUrl = `${origin}/?sesi=${encodeURIComponent(tournamentId)}`
    const text = buildShareText(tournamentName, standings, matches.length, sessionUrl)
    return NextResponse.redirect(buildWhatsAppUrl(text), { status: 302 })
  } catch (error) {
    console.error('GET /api/share error:', error)
    return new NextResponse('Gagal menyusun teks share.', { status: 500 })
  }
}
