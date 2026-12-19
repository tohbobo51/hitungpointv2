import { and, desc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import {
  getMidtransTransactionStatus,
  midtransAmountMatches,
  MidtransStatusError,
} from '@/lib/midtrans'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { midtransPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { decideRegistration, getRegistrationRecord } from '@/lib/slot-service'
import { publicRegistrationView, webOwner } from '../../_shared'
import { memberSession } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })

  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Database belum siap. Coba lagi nanti.' }, { status: 503 })

  const body = await request.json().catch(() => null) as { code?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })

  const owner = webOwner(user.id)
  const [registration] = await sessionDb.select().from(slotRegistrations).where(and(
    eq(slotRegistrations.code, code),
    eq(slotRegistrations.provider, owner.provider),
    eq(slotRegistrations.chatId, owner.chatId),
    eq(slotRegistrations.userId, owner.userId),
  )).limit(1)
  if (!registration) return NextResponse.json({ error: 'Pendaftaran tidak ditemukan di browser ini.' }, { status: 404 })

  const [payment] = await sessionDb.select().from(midtransPayments)
    .where(eq(midtransPayments.registrationId, registration.id))
    .orderBy(desc(midtransPayments.createdAt)).limit(1)
  if (!payment) return NextResponse.json({ error: 'Invoice Midtrans belum dibuat. Tekan Bayar via Midtrans terlebih dahulu.' }, { status: 404 })
  if (!['PENDING', 'PAID', 'EXPIRED', 'FAILED'].includes(payment.status)) {
    return NextResponse.json({ error: `Invoice Midtrans berstatus ${payment.status}.` }, { status: 409 })
  }

  try {
    const provider = await getMidtransTransactionStatus(payment.orderId)
    if (provider.order_id && provider.order_id !== payment.orderId) {
      return NextResponse.json({ error: 'Order ID dari Midtrans tidak cocok.' }, { status: 400 })
    }
    if (provider.gross_amount && !midtransAmountMatches(provider.gross_amount, payment.amount)) {
      console.error('Midtrans status amount mismatch:', payment.orderId)
      return NextResponse.json({ error: 'Nominal transaksi dari Midtrans tidak cocok. Hubungi panitia.' }, { status: 400 })
    }
    if (provider.currency && provider.currency !== 'IDR') {
      return NextResponse.json({ error: 'Mata uang transaksi dari Midtrans tidak cocok.' }, { status: 400 })
    }

    const transactionStatus = provider.transaction_status.toLowerCase()
    const paid = provider.status_code === '200'
      && (transactionStatus === 'settlement'
        || (transactionStatus === 'capture' && provider.fraud_status?.toLowerCase() === 'accept'))
    const nextStatus: 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED' | null = paid
      ? 'PAID'
      : ['pending', 'authorize', 'capture'].includes(transactionStatus)
        ? 'PENDING'
        : transactionStatus === 'expire'
          ? 'EXPIRED'
          : ['deny', 'cancel', 'failure'].includes(transactionStatus)
            ? 'FAILED'
            : null

    if (!nextStatus) {
      const currentRecord = await getRegistrationRecord(registration.id)
      if (!currentRecord) return NextResponse.json({ error: 'Pendaftaran tidak ditemukan.' }, { status: 404 })
      return NextResponse.json({
        providerStatus: provider.transaction_status,
        registration: publicRegistrationView(currentRecord),
      })
    }

    let registrationToApprove: string | null = null
    await sessionDb.transaction(async (tx) => {
      const [currentPayment] = await tx.select().from(midtransPayments)
        .where(eq(midtransPayments.id, payment.id)).for('update')
      if (!currentPayment) return
      if (['PAID', 'EXPIRED', 'FAILED'].includes(currentPayment.status) && nextStatus !== 'PAID') return

      await tx.update(midtransPayments).set({
        status: nextStatus,
        transactionId: provider.transaction_id || currentPayment.transactionId,
        paymentType: provider.payment_type || currentPayment.paymentType,
        updatedAt: new Date(),
      }).where(eq(midtransPayments.id, currentPayment.id))
      if (nextStatus !== 'PAID') return

      const [lockedRegistration] = await tx.select().from(slotRegistrations)
        .where(eq(slotRegistrations.id, registration.id)).for('update')
      if (!lockedRegistration || lockedRegistration.status === 'DITERIMA') return
      if (lockedRegistration.status === 'MENUNGGU_BUKTI' || lockedRegistration.status === 'KEDALUWARSA') {
        const now = new Date()
        const slotStillHeld = lockedRegistration.status === 'MENUNGGU_BUKTI'
          && lockedRegistration.heldUntil !== null
          && lockedRegistration.heldUntil.getTime() > now.getTime()
        await tx.update(slotRegistrations).set({
          status: 'MENUNGGU_VERIFIKASI',
          heldUntil: null,
          overQuota: !slotStillHeld,
          proofSentAt: now,
          updatedAt: now,
        }).where(eq(slotRegistrations.id, lockedRegistration.id))
        if (slotStillHeld) registrationToApprove = lockedRegistration.id
        return
      }
      if (lockedRegistration.status === 'MENUNGGU_VERIFIKASI') registrationToApprove = lockedRegistration.id
    })

    if (registrationToApprove) {
      try {
        await decideRegistration(registrationToApprove, 'TERIMA', 'midtrans-status-check')
      } catch (error) {
        console.error('Midtrans paid but registration needs admin review:', error)
      }
    }

    const record = await getRegistrationRecord(registration.id)
    if (!record) return NextResponse.json({ error: 'Pendaftaran tidak ditemukan.' }, { status: 404 })
    return NextResponse.json({ providerStatus: provider.transaction_status, registration: publicRegistrationView(record) })
  } catch (error) {
    if (error instanceof MidtransStatusError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('POST /api/slots/midtrans/status error:', error)
    return NextResponse.json({ error: 'Gagal memeriksa status pembayaran ke Midtrans.' }, { status: 502 })
  }
}
