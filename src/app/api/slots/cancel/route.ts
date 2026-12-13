import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { cancelRegistration, SlotError } from '@/lib/slot-service'
import { sessionDb, slotRegistrations } from '@/lib/session-db'
import { publicRegistrationView, readVisitorId, webOwner } from '../_shared'

export const dynamic = 'force-dynamic'

/** POST /api/slots/cancel — batalkan pendaftaran sendiri selama bukti belum dikirim */
export async function POST(request: NextRequest) {
  const visitorId = readVisitorId(request)
  if (!visitorId) {
    return NextResponse.json(
      { error: 'Sesi browser tidak terbaca. Muat ulang halaman, lalu coba lagi.' },
      { status: 400 }
    )
  }
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const code = String(body?.code ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      return NextResponse.json({ error: 'Kode pendaftaran belum benar.' }, { status: 400 })
    }
    const owner = webOwner(visitorId)
    // Kepemilikan dicek di sini DAN di dalam cancelRegistration (ganda untuk aman)
    const [row] = await sessionDb
      .select({ id: slotRegistrations.id })
      .from(slotRegistrations)
      .where(
        and(
          eq(slotRegistrations.code, code),
          eq(slotRegistrations.provider, owner.provider),
          eq(slotRegistrations.chatId, owner.chatId),
          eq(slotRegistrations.userId, owner.userId)
        )
      )
      .limit(1)
    if (!row) {
      return NextResponse.json(
        { error: 'Pendaftaran tidak ditemukan di browser ini. Bila kamu mendaftar dari perangkat lain, batalkan lewat admin.' },
        { status: 404 }
      )
    }
    const record = await cancelRegistration(row.id, { kind: 'owner', ...owner })
    return NextResponse.json({ registration: publicRegistrationView(record) })
  } catch (error) {
    if (error instanceof SlotError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    console.error('POST /api/slots/cancel error:', error)
    return NextResponse.json({ error: 'Gagal membatalkan pendaftaran. Coba lagi.' }, { status: 500 })
  }
}
