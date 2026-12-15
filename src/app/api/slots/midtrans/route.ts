import { randomBytes } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { createMidtransSnap } from '@/lib/midtrans'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { duitkuPayments, midtransPayments, newId, sessionDb, slotRegistrations, slotSchedules } from '@/lib/session-db'
import { readVisitorId } from '../_shared'

export const dynamic = 'force-dynamic'

function validEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

export async function POST(request: NextRequest) {
  if (getActivePaymentGateway() !== 'midtrans') {
    return NextResponse.json({ error: 'Gateway pembayaran saat ini bukan Midtrans.' }, { status: 409 })
  }
  const visitorId = readVisitorId(request)
  if (!visitorId) return NextResponse.json({ error: 'Sesi browser tidak terbaca. Muat ulang halaman.' }, { status: 400 })

  const schema = await ensureDatabaseSchema()
  if (!schema.ok) {
    console.error('Midtrans schema bootstrap failed:', schema.error)
    return NextResponse.json({ error: 'Database pembayaran belum siap. Hubungi admin.' }, { status: 503 })
  }

  const body = await request.json().catch(() => null) as { code?: unknown; email?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
  if (email && !validEmail(email)) return NextResponse.json({ error: 'Alamat email untuk invoice Midtrans tidak valid.' }, { status: 400 })

  let pending: { id: string; orderId: string; amount: number; teamName: string; code: string; paymentUrl?: string | null }
  try {
    pending = await sessionDb.transaction(async (tx) => {
      const [registration] = await tx.select().from(slotRegistrations).where(and(
        eq(slotRegistrations.code, code),
        eq(slotRegistrations.provider, 'web'),
        eq(slotRegistrations.chatId, visitorId),
        eq(slotRegistrations.userId, visitorId)
      )).for('update')
      if (!registration) throw new Error('NOT_FOUND')
      if (registration.status !== 'MENUNGGU_BUKTI' || !registration.heldUntil || registration.heldUntil.getTime() <= Date.now()) {
        throw new Error('NOT_PAYABLE')
      }
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, registration.scheduleId))
      if (!schedule) throw new Error('NOT_FOUND')
      if (schedule.fee <= 0) throw new Error('FREE')
      const [otherGatewayPayment] = await tx.select().from(duitkuPayments)
        .where(eq(duitkuPayments.registrationId, registration.id))
        .orderBy(desc(duitkuPayments.createdAt)).limit(1)
      if (otherGatewayPayment?.status === 'CREATING'
        && Date.now() - otherGatewayPayment.createdAt.getTime() < 2 * 60_000) {
        throw new Error('OTHER_GATEWAY_PENDING')
      }
      if (otherGatewayPayment?.status === 'PENDING') {
        const otherAgeMs = Date.now() - otherGatewayPayment.createdAt.getTime()
        if (otherAgeMs < 12 * 60_000) throw new Error('OTHER_GATEWAY_PENDING')
        await tx.update(duitkuPayments).set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(duitkuPayments.id, otherGatewayPayment.id))
      }
      const [latest] = await tx.select().from(midtransPayments)
        .where(eq(midtransPayments.registrationId, registration.id))
        .orderBy(desc(midtransPayments.createdAt))
        .limit(1)
      if (latest?.status === 'PAID') throw new Error('ALREADY_PAID')
      const paymentAgeMs = latest ? Date.now() - latest.createdAt.getTime() : 0
      if (latest?.status === 'PENDING' && latest.paymentUrl && paymentAgeMs < 12 * 60_000) {
        return { id: latest.id, orderId: latest.orderId, amount: latest.amount, teamName: registration.teamName, code: registration.code, paymentUrl: latest.paymentUrl }
      }
      if (latest?.status === 'CREATING' && paymentAgeMs < 2 * 60_000) throw new Error('CREATING')
      if (latest && (latest.status === 'PENDING' || latest.status === 'CREATING')) {
        await tx.update(midtransPayments).set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(midtransPayments.id, latest.id))
      }
      const orderId = `HP${registration.code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
      const id = newId()
      await tx.insert(midtransPayments).values({
        id,
        registrationId: registration.id,
        orderId,
        email: email || '',
        amount: schedule.fee,
        status: 'CREATING',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      return { id, orderId, amount: schedule.fee, teamName: registration.teamName, code: registration.code }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'NOT_FOUND') return NextResponse.json({ error: 'Pendaftaran tidak ditemukan di browser ini.' }, { status: 404 })
    if (message === 'NOT_PAYABLE') return NextResponse.json({ error: 'Pendaftaran tidak lagi menunggu pembayaran. Segarkan status atau hubungi panitia.' }, { status: 409 })
    if (message === 'ALREADY_PAID') return NextResponse.json({ error: 'Pembayaran pendaftaran ini sudah berhasil.' }, { status: 409 })
    if (message === 'FREE') return NextResponse.json({ error: 'Jadwal ini tidak memerlukan pembayaran.' }, { status: 400 })
    if (message === 'CREATING') return NextResponse.json({ error: 'Invoice sedang dibuat. Tunggu sebentar lalu coba lagi.' }, { status: 409 })
    if (message === 'OTHER_GATEWAY_PENDING') return NextResponse.json({ error: 'Invoice Duitku masih aktif atau sedang dibuat untuk pendaftaran ini. Selesaikan atau tunggu invoice kedaluwarsa sebelum berpindah gateway.' }, { status: 409 })
    console.error('Midtrans order preparation error:', error)
    return NextResponse.json({ error: 'Gagal menyiapkan invoice. Coba lagi.' }, { status: 500 })
  }

  if (pending.paymentUrl) return NextResponse.json({ paymentUrl: pending.paymentUrl })

  try {
    const origin = new URL(request.url).origin
    const notificationOrigin = process.env.VERCEL_ENV === 'production'
      ? 'https://hitungpointv2.vercel.app'
      : origin
    const snap = await createMidtransSnap({
      amount: pending.amount,
      orderId: pending.orderId,
      teamName: pending.teamName,
      email: email || undefined,
      notificationUrl: `${notificationOrigin}/api/midtrans/notification`,
      finishUrl: `${origin}/daftar`,
    })
    await sessionDb.update(midtransPayments).set({
      snapToken: snap.token,
      paymentUrl: snap.redirect_url,
      status: 'PENDING',
      updatedAt: new Date(),
    }).where(eq(midtransPayments.id, pending.id))
    return NextResponse.json({ paymentUrl: snap.redirect_url, orderId: pending.orderId })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal membuat invoice.'
    await sessionDb.update(midtransPayments).set({ status: 'FAILED', updatedAt: new Date() })
      .where(eq(midtransPayments.id, pending.id)).catch(() => undefined)
    if (message.includes('MIDTRANS_SERVER_KEY')) {
      return NextResponse.json({ error: 'Midtrans belum diaktifkan. Admin perlu mengisi konfigurasi Midtrans di Vercel.' }, { status: 503 })
    }
    console.error('Midtrans create transaction error:', message)
    return NextResponse.json({ error: 'Midtrans gagal membuat checkout. Periksa konfigurasi merchant dan coba lagi.' }, { status: 502 })
  }
}
