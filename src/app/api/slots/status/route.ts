import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getRegistrationRecord } from '@/lib/slot-service'
import { sessionDb, slotRegistrations } from '@/lib/session-db'
import { publicRegistrationView } from '../_shared'

export const dynamic = 'force-dynamic'

/**
 * GET /api/slots/status?code=XXXXXX — cek status satu pendaftaran lewat
 * kodenya, dari perangkat mana pun. Tanpa QRIS dan tanpa aksi: kalau mau
 * membayar/membatalkan, lakukan dari browser tempat pendaftaran dibuat.
 */
export async function GET(request: NextRequest) {
  try {
    const code = (request.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      return NextResponse.json({ error: 'Kode pendaftaran belum benar.' }, { status: 400 })
    }
    const [row] = await sessionDb
      .select({ id: slotRegistrations.id })
      .from(slotRegistrations)
      .where(eq(slotRegistrations.code, code))
      .limit(1)
    if (!row) {
      return NextResponse.json({ error: 'Kode tidak ditemukan. Cek lagi atau hubungi admin.' }, { status: 404 })
    }
    const record = await getRegistrationRecord(row.id)
    if (!record) {
      return NextResponse.json({ error: 'Kode tidak ditemukan. Cek lagi atau hubungi admin.' }, { status: 404 })
    }
    return NextResponse.json({ registration: publicRegistrationView(record) })
  } catch (error) {
    console.error('GET /api/slots/status error:', error)
    return NextResponse.json({ error: 'Gagal memuat status. Coba lagi.' }, { status: 500 })
  }
}
