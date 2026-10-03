import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// GET /api/settings — pengaturan turnamen
export async function GET() {
  try {
    let setting = await db.setting.findUnique({ where: { id: 'main' } })
    if (!setting) {
      setting = await db.setting.create({ data: { id: 'main' } })
    }
    return NextResponse.json({ tournamentName: setting.tournamentName })
  } catch (error) {
    console.error('GET /api/settings error:', error)
    return NextResponse.json(
      { error: 'Gagal memuat pengaturan.' },
      { status: 500 }
    )
  }
}

// PUT /api/settings — simpan nama turnamen
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json()
    const tournamentName = String(body?.tournamentName ?? '')
      .trim()
      .slice(0, 80)
    if (!tournamentName) {
      return NextResponse.json(
        { error: 'Nama turnamen tidak boleh kosong.' },
        { status: 400 }
      )
    }

    const setting = await db.setting.upsert({
      where: { id: 'main' },
      create: { id: 'main', tournamentName },
      update: { tournamentName },
    })

    return NextResponse.json({ tournamentName: setting.tournamentName })
  } catch (error) {
    console.error('PUT /api/settings error:', error)
    return NextResponse.json(
      { error: 'Gagal menyimpan pengaturan.' },
      { status: 500 }
    )
  }
}
