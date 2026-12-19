import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { getRegistrationRecord } from '@/lib/slot-service'
import { sessionDb, slotRegistrations } from '@/lib/session-db'
import { publicRegistrationView } from '../_shared'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

/**
 * GET /api/slots/status?code=XXXXXX — cek status pendaftaran milik akun anggota.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await memberSession()
    if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })
    const code = (request.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      return NextResponse.json({ error: 'Kode pendaftaran belum benar.' }, { status: 400 })
    }
    const [row] = await sessionDb
      .select({ id: slotRegistrations.id })
      .from(slotRegistrations)
      .where(and(eq(slotRegistrations.code, code), eq(slotRegistrations.provider, 'web'), eq(slotRegistrations.chatId, user.id), eq(slotRegistrations.userId, user.id)))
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
