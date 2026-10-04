import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/logs?tournamentId=xxx — riwayat versi match (siapa ubah apa, kapan) — admin
export async function GET(request: NextRequest) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }

  try {
    const tournamentId = request.nextUrl.searchParams.get('tournamentId') ?? ''
    if (!tournamentId) {
      return NextResponse.json({ error: 'Turnamen belum dipilih.' }, { status: 400 })
    }
    const logs = await db.matchLog.findMany({
      where: { tournamentId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return NextResponse.json({ logs })
  } catch (error) {
    console.error('GET /api/logs error:', error)
    return NextResponse.json({ error: 'Gagal memuat riwayat.' }, { status: 500 })
  }
}
