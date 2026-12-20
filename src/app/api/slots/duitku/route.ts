import { randomBytes } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { createDuitkuInvoice } from '@/lib/duitku'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { duitkuPayments, midtransPayments, newId, sessionDb, slotRegistrations } from '@/lib/session-db'
import { slotSchedules } from '@/lib/session-db'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

function validEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

export async function POST(request: NextRequest) {
  if (getActivePaymentGateway() !== 'duitku') {
    return NextResponse.json({ error: 'Gateway pembayaran saat ini bukan Duitku.' }, { status: 409 })
  }
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })

  const schema = await ensureDatabaseSchema()
  if (!schema.ok) {
    console.error('Duitku schema bootstrap failed:', schema.error)
    return NextResponse.json({ error: 'Database pembayaran belum siap. Hubungi admin.' }, { status: 503 })
  }

  const body = await request.json().catch(() => null) as { code?: unknown; email?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  const email = (typeof body?.email === 'string' && body.email.trim() ? body.email.trim() : String(user.email ?? '')).trim()
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
  if (!validEmail(email)) return NextResponse.json({ error: 'Masukkan alamat email yang valid untuk invoice Duitku.' }, { status: 400 })

  let pending: { id: string; merchantOrderId: string; amount: number; teamName: string; code: string; scheduleId: string; paymentUrl?: string | null }
  try {
    pending = await sessionDb.transaction(async (tx) => {
      const [registration] = await tx.select().from(slotRegistrations).where(and(
        eq(slotRegistrations.code, code),
        eq(slotRegistrations.provider, 'web'),
        eq(slotRegistrations.chatId, user.id),
        eq(slotRegistrations.userId, user.id)
      )).for('update')
      if (!registration) throw new Error('NOT_FOUND')
      if (registration.status !== 'MENUNGGU_BUKTI' || !registration.heldUntil || registration.heldUntil.getTime() <= Date.now()) {
        throw new Error('NOT_PAYABLE')
      }
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, registration.scheduleId))
      if (!schedule) throw new Error('NOT_FOUND')
      if (schedule.fee <= 0) throw new Error('FREE')
      const [otherGatewayPayment] = await tx.select().from(midtransPayments)
        .where(eq(midtransPayments.registrationId, registration.id))
        .orderBy(desc(midtransPayments.createdAt)).limit(1)
      if (otherGatewayPayment?.status === 'CREATING'
        && Date.now() - otherGatewayPayment.createdAt.getTime() < 2 * 60_000) {
        throw new Error('OTHER_GATEWAY_PENDING')
      }
      if (otherGatewayPayment?.status === 'PENDING') {
        const otherAgeMs = Date.now() - otherGatewayPayment.createdAt.getTime()
        if (otherAgeMs < 12 * 60_000) throw new Error('OTHER_GATEWAY_PENDING')
        await tx.update(midtransPayments).set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(midtransPayments.id, otherGatewayPayment.id))
      }
      const [latest] = await tx.select().from(duitkuPayments)
        .where(eq(duitkuPayments.registrationId, registration.id))
        .orderBy(desc(duitkuPayments.createdAt))
        .limit(1)
      if (latest?.status === 'PAID') throw new Error('ALREADY_PAID')
      const paymentAgeMs = latest ? Date.now() - latest.createdAt.getTime() : 0
      if (latest?.status === 'PENDING' && latest.paymentUrl && paymentAgeMs < 12 * 60_000) {
        return {
          id: latest.id,
          merchantOrderId: latest.merchantOrderId,
          amount: latest.amount,
          teamName: registration.teamName,
          code: registration.code,
          scheduleId: registration.scheduleId,
          paymentUrl: latest.paymentUrl,
        }
      }
      if (latest?.status === 'CREATING' && paymentAgeMs < 2 * 60_000) throw new Error('CREATING')
      if (latest && (latest.status === 'PENDING' || latest.status === 'CREATING')) {
        await tx.update(duitkuPayments).set({ status: 'EXPIRED', updatedAt: new Date() })
          .where(eq(duitkuPayments.id, latest.id))
      }
      const merchantOrderId = `HP${registration.code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
      const id = newId()
      await tx.insert(duitkuPayments).values({
        id,
        registrationId: registration.id,
        merchantOrderId,
        email,
        amount: schedule.fee,
        status: 'CREATING',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      return { id, merchantOrderId, amount: schedule.fee, teamName: registration.teamName, code: registration.code, scheduleId: registration.scheduleId }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'NOT_FOUND') return NextResponse.json({ error: 'Pendaftaran tidak ditemukan di browser ini.' }, { status: 404 })
    if (message === 'NOT_PAYABLE') return NextResponse.json({ error: 'Pendaftaran tidak lagi menunggu pembayaran. Segarkan status atau hubungi panitia.' }, { status: 409 })
    if (message === 'ALREADY_PAID') return NextResponse.json({ error: 'Pembayaran pendaftaran ini sudah berhasil.' }, { status: 409 })
    if (message === 'FREE') return NextResponse.json({ error: 'Jadwal ini tidak memerlukan pembayaran.' }, { status: 400 })
    if (message === 'CREATING') return NextResponse.json({ error: 'Invoice sedang dibuat. Tunggu sebentar lalu coba lagi.' }, { status: 409 })
    if (message === 'OTHER_GATEWAY_PENDING') return NextResponse.json({ error: 'Invoice Midtrans masih aktif atau sedang dibuat untuk pendaftaran ini. Selesaikan atau tunggu invoice kedaluwarsa sebelum berpindah gateway.' }, { status: 409 })
    console.error('Duitku order preparation error:', error)
    return NextResponse.json({ error: 'Gagal menyiapkan invoice. Coba lagi.' }, { status: 500 })
  }

  if (pending.paymentUrl) {
    return NextResponse.json({ paymentUrl: pending.paymentUrl })
  }

  try {
    const origin = new URL(request.url).origin
    const invoice = await createDuitkuInvoice({
      amount: pending.amount,
      merchantOrderId: pending.merchantOrderId,
      productDetails: `Pendaftaran ${pending.teamName} - ${pending.code}`,
      email,
      customerVaName: pending.teamName,
      callbackUrl: `${origin}/api/duitku/callback`,
      returnUrl: `${origin}/api/duitku/return?code=${encodeURIComponent(pending.code)}`,
      expiryPeriod: 10,
    })
    await sessionDb.update(duitkuPayments).set({
      reference: invoice.reference,
      paymentUrl: invoice.paymentUrl,
      status: 'PENDING',
      updatedAt: new Date(),
    }).where(eq(duitkuPayments.id, pending.id))
    return NextResponse.json({ paymentUrl: invoice.paymentUrl, reference: invoice.reference, merchantOrderId: pending.merchantOrderId })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal membuat invoice.'
    await sessionDb.update(duitkuPayments).set({ status: 'FAILED', updatedAt: new Date() })
      .where(eq(duitkuPayments.id, pending.id)).catch(() => undefined)
    if (message.includes('DUITKU_MERCHANT_CODE')) {
      return NextResponse.json({ error: 'Pembayaran Duitku belum diaktifkan. Admin perlu mengisi konfigurasi Duitku di Vercel.' }, { status: 503 })
    }
    console.error('Duitku createInvoice error:', error)
    return NextResponse.json({ error: 'Duitku gagal membuat invoice. Periksa konfigurasi merchant dan coba lagi.' }, { status: 502 })
  }
}
