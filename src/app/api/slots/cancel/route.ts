import { NextRequest, NextResponse } from 'next/server'
import { and, desc, eq } from 'drizzle-orm'
import { cancelMidtransTransaction, MidtransCancellationError } from '@/lib/midtrans'
import { cancelRegistration, SlotError } from '@/lib/slot-service'
import { duitkuPayments, midtransPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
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
    const schema = await ensureDatabaseSchema()
    if (!schema.ok) return NextResponse.json({ error: 'Database belum siap. Coba lagi nanti.' }, { status: 503 })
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
    const [[latestDuitku], [latestMidtrans]] = await Promise.all([
      sessionDb.select().from(duitkuPayments)
        .where(eq(duitkuPayments.registrationId, row.id))
        .orderBy(desc(duitkuPayments.createdAt)).limit(1),
      sessionDb.select().from(midtransPayments)
        .where(eq(midtransPayments.registrationId, row.id))
        .orderBy(desc(midtransPayments.createdAt)).limit(1),
    ])
    const activePayment = [latestDuitku, latestMidtrans]
      .filter((payment) => payment?.status === 'PENDING')
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    if (activePayment) {
      const checkoutAgeMs = Date.now() - activePayment.createdAt.getTime()
      if (activePayment === latestMidtrans && latestMidtrans) {
        const providerStatus = await cancelMidtransTransaction(latestMidtrans.orderId)
        await sessionDb.update(midtransPayments).set({ status: providerStatus, updatedAt: new Date() })
          .where(eq(midtransPayments.id, latestMidtrans.id))
      } else {
        if (checkoutAgeMs < 12 * 60_000) {
          return NextResponse.json({ error: 'Invoice Duitku masih aktif. Selesaikan pembayaran atau tunggu invoice kedaluwarsa sebelum membatalkan.' }, { status: 409 })
        }
        await sessionDb.update(duitkuPayments).set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(duitkuPayments.id, activePayment.id))
      }
    }
    const record = await cancelRegistration(row.id, { kind: 'owner', ...owner })
    return NextResponse.json({ registration: publicRegistrationView(record) })
  } catch (error) {
    if (error instanceof MidtransCancellationError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    if (error instanceof SlotError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    console.error('POST /api/slots/cancel error:', error)
    return NextResponse.json({ error: 'Gagal membatalkan pendaftaran. Coba lagi.' }, { status: 500 })
  }
}
