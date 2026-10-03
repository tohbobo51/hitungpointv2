import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { calculateResult, type RawTeamResult } from '@/lib/tournament'

// GET /api/matches — daftar semua match + hasilnya
export async function GET() {
  try {
    const matches = await db.match.findMany({
      orderBy: { matchNumber: 'asc' },
      include: { results: { orderBy: { rank: 'asc' } } },
    })
    return NextResponse.json({ matches })
  } catch (error) {
    console.error('GET /api/matches error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat data match.' },
      { status: 500 }
    )
  }
}

// POST /api/matches — simpan hasil match (upsert berdasarkan matchNumber)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const matchNumber = Math.round(Number(body?.matchNumber))
    const rawResults: RawTeamResult[] = Array.isArray(body?.results)
      ? body.results
      : []

    if (!Number.isFinite(matchNumber) || matchNumber < 1 || matchNumber > 50) {
      return NextResponse.json(
        { error: 'Nomor match tidak valid (1-50).' },
        { status: 400 }
      )
    }
    if (rawResults.length === 0) {
      return NextResponse.json(
        { error: 'Minimal 1 tim harus ada pada hasil match.' },
        { status: 400 }
      )
    }

    // Validasi & normalisasi setiap baris
    const seenRanks = new Set<number>()
    const cleaned: RawTeamResult[] = []
    for (const r of rawResults) {
      const rank = Math.round(Number(r?.rank))
      const teamName = String(r?.teamName ?? '').trim().slice(0, 60)
      const kills = Math.round(Number(r?.kills))
      if (!Number.isFinite(rank) || rank < 1 || rank > 50) {
        return NextResponse.json(
          { error: `Rank tidak valid: "${r?.rank}" pada tim "${teamName || '?'}".` },
          { status: 400 }
        )
      }
      if (!teamName) {
        return NextResponse.json(
          { error: `Nama tim kosong pada rank ${rank}.` },
          { status: 400 }
        )
      }
      if (!Number.isFinite(kills) || kills < 0 || kills > 100) {
        return NextResponse.json(
          { error: `Jumlah kill tidak valid pada tim "${teamName}".` },
          { status: 400 }
        )
      }
      if (seenRanks.has(rank)) {
        return NextResponse.json(
          { error: `Rank ${rank} muncul lebih dari satu kali.` },
          { status: 400 }
        )
      }
      seenRanks.add(rank)
      cleaned.push({ rank, teamName, kills })
    }

    // Hitung poin secara deterministik (bukan dari input AI/admin)
    const calculated = cleaned
      .map(calculateResult)
      .sort((a, b) => a.rank - b.rank)

    // Upsert: jika match sudah ada, ganti seluruh hasilnya
    const match = await db.match.upsert({
      where: { matchNumber },
      create: {
        matchNumber,
        results: {
          create: calculated.map((c) => ({
            rank: c.rank,
            teamName: c.teamName,
            kills: c.kills,
            placementPoint: c.placementPoint,
            killPoint: c.killPoint,
            totalPoint: c.totalPoint,
          })),
        },
      },
      update: {
        // hapus hasil lama lalu buat baru
        results: {
          deleteMany: {},
          create: calculated.map((c) => ({
            rank: c.rank,
            teamName: c.teamName,
            kills: c.kills,
            placementPoint: c.placementPoint,
            killPoint: c.killPoint,
            totalPoint: c.totalPoint,
          })),
        },
      },
      include: { results: { orderBy: { rank: 'asc' } } },
    })

    return NextResponse.json({ match }, { status: 201 })
  } catch (error) {
    console.error('POST /api/matches error:', error)
    return NextResponse.json(
      { error: 'Gagal menyimpan match.' },
      { status: 500 }
    )
  }
}
