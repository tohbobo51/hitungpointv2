import { randomBytes } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { BINDERPAY_PAYMENT_EXPIRY_MINUTES, createBinderPayPayment, createBinderPayQris, getBinderPayConfig } from '@/lib/binderpay'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { binderpayPayments, duitkuPayments, ipaymuPayments, midtransPayments, newId, sessionDb, slotRegistrations, slotSchedules } from '@/lib/session-db'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

function validEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

interface QrPayload { url: string; content: string; total: number; fee: number; expiresAt: string }

export async function POST(request: NextRequest) {
  if (getActivePaymentGateway() !== 'binderpay') {
    return NextResponse.json({ error: 'Gateway pembayaran saat ini bukan BinderPay.' }, { status: 409 })
  }
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })

  const schema = await ensureDatabaseSchema()
  if (!schema.ok) {
    console.error('BinderPay schema bootstrap failed:', schema.error)
    return NextResponse.json({ error: 'Database pembayaran belum siap. Hubungi admin.' }, { status: 503 })
  }

  const body = await request.json().catch(() => null) as { code?: unknown; email?: unknown; method?: unknown } | null
  const isQris = body?.method === 'qris'
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
  if (email && !validEmail(email)) return NextResponse.json({ error: 'Alamat email untuk invoice BinderPay tidak valid.' }, { status: 400 })

  try {
    // Fail before inserting an invoice if credentials have not yet been configured.
    getBinderPayConfig()
  } catch (error) {
    console.error('BinderPay is not configured:', error instanceof Error ? error.message : 'unknown error')
    return NextResponse.json({ error: 'BinderPay belum dikonfigurasi. Admin perlu mengisi kredensial BinderPay di environment Vercel.' }, { status: 503 })
  }

  let pending: { id: string; externalId: string; amount: number; teamName: string; phone: string | null; paymentUrl?: string | null; qr?: QrPayload }
  try {
    pending = await sessionDb.transaction(async (tx) => {
      const [registration] = await tx.select().from(slotRegistrations).where(and(
        eq(slotRegistrations.code, code),
        eq(slotRegistrations.provider, 'web'),
        eq(slotRegistrations.chatId, user.id),
        eq(slotRegistrations.userId, user.id)
      )).for('update')
      if (!registration) throw new Error('NOT_FOUND')
      if (registration.status !== 'MENUNGGU_BUKTI') throw new Error('NOT_PAYABLE')
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, registration.scheduleId))
      if (!schedule) throw new Error('NOT_FOUND')
      if (schedule.fee <= 0) throw new Error('FREE')
      if (schedule.fee < 1_000) throw new Error('MINIMUM')

      const [latestBinderPay] = await tx.select().from(binderpayPayments)
        .where(eq(binderpayPayments.registrationId, registration.id))
        .orderBy(desc(binderpayPayments.createdAt)).limit(1)
      if (latestBinderPay?.status === 'PAID') throw new Error('ALREADY_PAID')

      const now = Date.now()
      const [latestDuitku] = await tx.select().from(duitkuPayments).where(eq(duitkuPayments.registrationId, registration.id)).orderBy(desc(duitkuPayments.createdAt)).limit(1)
      const [latestMidtrans] = await tx.select().from(midtransPayments).where(eq(midtransPayments.registrationId, registration.id)).orderBy(desc(midtransPayments.createdAt)).limit(1)
      const [latestIpaymu] = await tx.select().from(ipaymuPayments).where(eq(ipaymuPayments.registrationId, registration.id)).orderBy(desc(ipaymuPayments.createdAt)).limit(1)
      for (const [name, payment] of [['Duitku', latestDuitku], ['Midtrans', latestMidtrans], ['iPaymu', latestIpaymu]] as const) {
        if (!payment || !['CREATING', 'PENDING'].includes(payment.status)) continue
        const age = now - payment.createdAt.getTime()
        if (payment.status === 'CREATING' && age < 2 * 60_000) throw new Error(`OTHER_${name.toUpperCase()}_PENDING`)
        if (payment.status === 'PENDING' && age < 12 * 60_000) throw new Error(`OTHER_${name.toUpperCase()}_PENDING`)
        const table = name === 'Duitku' ? duitkuPayments : name === 'Midtrans' ? midtransPayments : ipaymuPayments
        await tx.update(table).set({ status: 'EXPIRED', updatedAt: new Date() }).where(eq(table.id, payment.id))
      }

      const ageMs = latestBinderPay ? now - latestBinderPay.createdAt.getTime() : 0
      if (isQris && latestBinderPay?.status === 'PENDING' && latestBinderPay.kind === 'QRIS' && (latestBinderPay.qrContent || latestBinderPay.qrUrl) && latestBinderPay.expiredAt && latestBinderPay.expiredAt.getTime() > now + 15_000) {
        return { id: latestBinderPay.id, externalId: latestBinderPay.externalId, amount: latestBinderPay.amount, teamName: registration.teamName, phone: registration.whatsappNumber, qr: { url: latestBinderPay.qrUrl ?? '', content: latestBinderPay.qrContent ?? '', total: latestBinderPay.payableAmount ?? latestBinderPay.amount, fee: latestBinderPay.feeAmount ?? 0, expiresAt: latestBinderPay.expiredAt.toISOString() } }
      }
      if (!isQris && latestBinderPay?.status === 'PENDING' && latestBinderPay.kind !== 'QRIS' && latestBinderPay.paymentUrl && ageMs < BINDERPAY_PAYMENT_EXPIRY_MINUTES * 60_000) {
        return { id: latestBinderPay.id, externalId: latestBinderPay.externalId, amount: latestBinderPay.amount, teamName: registration.teamName, phone: registration.whatsappNumber, paymentUrl: latestBinderPay.paymentUrl }
      }
      if (latestBinderPay?.status === 'CREATING' && ageMs < 2 * 60_000) throw new Error('CREATING')
      if (latestBinderPay && ['CREATING', 'PENDING'].includes(latestBinderPay.status)) {
        await tx.update(binderpayPayments).set({ status: 'EXPIRED', updatedAt: new Date() }).where(eq(binderpayPayments.id, latestBinderPay.id))
      }
      const externalId = `HP${registration.code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
      const id = newId()
      await tx.insert(binderpayPayments).values({
        id,
        registrationId: registration.id,
        externalId,
        email: email || '',
        amount: schedule.fee,
        status: 'CREATING',
        kind: isQris ? 'QRIS' : 'LINK',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      return { id, externalId, amount: schedule.fee, teamName: registration.teamName, phone: registration.whatsappNumber }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'NOT_FOUND') return NextResponse.json({ error: 'Pendaftaran tidak ditemukan di browser ini.' }, { status: 404 })
    if (message === 'NOT_PAYABLE') return NextResponse.json({ error: 'Pendaftaran tidak lagi menunggu pembayaran. Segarkan status atau hubungi panitia.' }, { status: 409 })
    if (message === 'ALREADY_PAID') return NextResponse.json({ error: 'Pembayaran pendaftaran ini sudah berhasil.' }, { status: 409 })
    if (message === 'FREE') return NextResponse.json({ error: 'Jadwal ini tidak memerlukan pembayaran.' }, { status: 400 })
    if (message === 'MINIMUM') return NextResponse.json({ error: 'Nominal pembayaran BinderPay minimal Rp1.000.' }, { status: 400 })
    if (message === 'CREATING') return NextResponse.json({ error: 'Invoice sedang dibuat. Tunggu sebentar lalu coba lagi.' }, { status: 409 })
    if (message.startsWith('OTHER_')) return NextResponse.json({ error: 'Invoice gateway lain masih aktif atau sedang dibuat untuk pendaftaran ini. Selesaikan atau tunggu invoice kedaluwarsa sebelum berpindah gateway.' }, { status: 409 })
    console.error('BinderPay order preparation error:', error)
    return NextResponse.json({ error: 'Gagal menyiapkan invoice BinderPay. Coba lagi.' }, { status: 500 })
  }

  if (pending.qr) return NextResponse.json({ qr: pending.qr, externalId: pending.externalId })
  if (pending.paymentUrl) return NextResponse.json({ paymentUrl: pending.paymentUrl, externalId: pending.externalId })

  if (isQris) {
    try {
      const qris = await createBinderPayQris({
        externalId: pending.externalId,
        amount: pending.amount,
        description: `Pendaftaran slot ${code} - ${pending.teamName}`,
        validityMinutes: BINDERPAY_PAYMENT_EXPIRY_MINUTES,
      })
      await sessionDb.update(binderpayPayments).set({
        status: 'PENDING',
        qrContent: qris.qrContent || null,
        qrUrl: qris.qrUrl || null,
        contractId: qris.contractId,
        payableAmount: qris.totalAmount,
        feeAmount: qris.feeAmount,
        expiredAt: qris.expiredAt,
        updatedAt: new Date(),
      }).where(eq(binderpayPayments.id, pending.id))
      return NextResponse.json({
        qr: { url: qris.qrUrl, content: qris.qrContent, total: qris.totalAmount, fee: qris.feeAmount, expiresAt: qris.expiredAt.toISOString() },
        externalId: pending.externalId,
      })
    } catch (error) {
      await sessionDb.update(binderpayPayments).set({ status: 'FAILED', updatedAt: new Date() })
        .where(eq(binderpayPayments.id, pending.id)).catch(() => undefined)
      console.error('BinderPay QRIS error:', error instanceof Error ? error.message : 'unknown')
      return NextResponse.json({ error: 'QRIS belum bisa dibuat. Coba lagi atau pakai tombol bayar biasa.' }, { status: 502 })
    }
  }

  const publicOrigin = process.env.PUBLIC_APP_URL?.trim().replace(/\/$/, '') || 'https://warungft.my.id'
  try {
    const origin = process.env.VERCEL_ENV === 'production' ? publicOrigin : new URL(request.url).origin
    const result = await createBinderPayPayment({
      externalId: pending.externalId,
      title: `Pendaftaran slot ${code}`,
      description: `Pembayaran tim ${pending.teamName}`,
      amount: pending.amount,
      name: pending.teamName,
      email: email || undefined,
      phone: pending.phone ?? undefined,
      redirectUrl: `${origin}/daftar`,
      callbackUrl: `${publicOrigin}/api/binderpay/callback`,
      expiryMinutes: BINDERPAY_PAYMENT_EXPIRY_MINUTES,
    })
    await sessionDb.update(binderpayPayments).set({
      linkId: result.linkId,
      paymentUrl: result.paymentUrl,
      status: 'PENDING',
      updatedAt: new Date(),
    }).where(eq(binderpayPayments.id, pending.id))
    return NextResponse.json({ paymentUrl: result.paymentUrl, externalId: pending.externalId })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal membuat invoice.'
    await sessionDb.update(binderpayPayments).set({ status: 'FAILED', updatedAt: new Date() })
      .where(eq(binderpayPayments.id, pending.id)).catch(() => undefined)
    console.error('BinderPay create payment error:', message)
    return NextResponse.json({ error: 'BinderPay gagal membuat checkout. Periksa konfigurasi partner dan coba lagi.' }, { status: 502 })
  }
}
