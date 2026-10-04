import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getAdminSession } from '@/lib/auth'
import { getSetting } from '@/lib/access'

export const dynamic = 'force-dynamic'

// GET /api/settings — publik: hanya nama turnamen.
// Admin login: juga mendapat scorerCode (untuk kartu "Kode Akses Panitia").
export async function GET() {
  try {
    const setting = await getSetting()
    const session = await getAdminSession()
    if (session) {
      return NextResponse.json({
        tournamentName: setting.tournamentName,
        scorerCode: setting.scorerCode,
      })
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

// PUT /api/settings — simpan nama turnamen &/or kode akses panitia (admin)
export async function PUT(request: NextRequest) {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const data: { tournamentName?: string; scorerCode?: string } = {}

    if (body?.tournamentName !== undefined) {
      const tournamentName = String(body.tournamentName).trim().slice(0, 80)
      if (!tournamentName) {
        return NextResponse.json(
          { error: 'Nama turnamen tidak boleh kosong.' },
          { status: 400 }
        )
      }
      data.tournamentName = tournamentName
    }

    if (body?.scorerCode !== undefined) {
      const scorerCode = String(body.scorerCode).trim().slice(0, 40)
      if (scorerCode.length < 4) {
        return NextResponse.json(
          { error: 'Kode akses panitia minimal 4 karakter.' },
          { status: 400 }
        )
      }
      data.scorerCode = scorerCode
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'Tidak ada perubahan.' }, { status: 400 })
    }

    const setting = await db.setting.upsert({
      where: { id: 'main' },
      create: { id: 'main', ...data },
      update: data,
    })

    return NextResponse.json({
      tournamentName: setting.tournamentName,
      scorerCode: setting.scorerCode,
    })
  } catch (error) {
    console.error('PUT /api/settings error:', error)
    return NextResponse.json(
      { error: 'Gagal menyimpan pengaturan.' },
      { status: 500 }
    )
  }
}
