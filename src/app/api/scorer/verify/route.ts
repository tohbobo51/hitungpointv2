import { NextRequest, NextResponse } from 'next/server'
import { getSetting, SCORER_CODE_HEADER } from '@/lib/access'

export const dynamic = 'force-dynamic'

// POST /api/scorer/verify — cek kode akses panitia untuk membuka halaman /scorer
// Kode bisa dikirim via body {code} atau header x-scorer-code.
export async function POST(request: NextRequest) {
  try {
    let code = request.headers.get(SCORER_CODE_HEADER)?.trim() ?? ''
    if (!code) {
      const body = await request.json().catch(() => null)
      code = String(body?.code ?? '').trim()
    }
    if (!code) {
      return NextResponse.json({ ok: false, error: 'Kode akses wajib diisi.' }, { status: 400 })
    }
    const setting = await getSetting()
    if (!setting.scorerCode || code !== setting.scorerCode) {
      return NextResponse.json({ ok: false, error: 'Kode akses salah.' }, { status: 401 })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('POST /api/scorer/verify error:', error)
    return NextResponse.json({ ok: false, error: 'Gagal memverifikasi kode.' }, { status: 500 })
  }
}
