import { eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import {
  getMidtransConfig,
  midtransAmountMatches,
  verifyMidtransNotification,
  type MidtransNotification,
} from '@/lib/midtrans'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { midtransPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { autoMoveAndApprove, decideRegistration } from '@/lib/slot-service'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) {
    console.error('Midtrans notification schema is unavailable:', schema.error)
    return NextResponse.json({ error: 'Database belum siap.' }, { status: 503 })
  }

  let config
  try {
    config = getMidtransConfig()
  } catch {
    return NextResponse.json({ error: 'Midtrans belum dikonfigurasi.' }, { status: 503 })
  }
  if (!config.signatureSecret) {
    console.error('Midtrans notification signature secret is not configured.')
    return NextResponse.json({ error: 'Signature Secret Key Midtrans belum dikonfigurasi.' }, { status: 503 })
  }

  const raw = await request.text()
  if (raw.length > 16_384) return NextResponse.json({ error: 'Payload terlalu besar.' }, { status: 413 })
  let notification: MidtransNotification
  try {
    notification = JSON.parse(raw) as MidtransNotification
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 })
  }
  if (typeof notification.order_id !== 'string'
    || typeof notification.status_code !== 'string'
    || typeof notification.gross_amount !== 'string'
    || typeof notification.signature_key !== 'string'
    || typeof notification.transaction_status !== 'string'
    || (notification.fraud_status !== undefined && typeof notification.fraud_status !== 'string')) {
    return NextResponse.json({ error: 'Parameter notifikasi tidak valid.' }, { status: 400 })
  }
  if (!verifyMidtransNotification(notification, config)) {
    console.warn('Midtrans notification rejected: invalid signature.')
    return NextResponse.json({ error: 'Signature tidak valid.' }, { status: 401 })
  }
  if (notification.currency && notification.currency !== 'IDR') {
    return NextResponse.json({ error: 'Mata uang transaksi tidak valid.' }, { status: 400 })
  }

  const paid = notification.status_code === '200'
    && (notification.transaction_status === 'settlement'
      || (notification.transaction_status === 'capture' && notification.fraud_status?.toLowerCase() === 'accept'))
  const nextStatus: 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED' | null = paid
    ? 'PAID'
    : notification.transaction_status === 'pending' || notification.transaction_status === 'authorize' || notification.transaction_status === 'capture'
      ? 'PENDING'
      : notification.transaction_status === 'expire'
        ? 'EXPIRED'
        : ['deny', 'cancel'].includes(notification.transaction_status)
          ? 'FAILED'
          : null

  // Status yang tidak dikenal tidak boleh menimpa keadaan invoice; balas sukses agar tidak diulang terus.
  if (!nextStatus) return NextResponse.json({ status: 'IGNORED' }, { status: 200 })

  try {
    const outcome = await sessionDb.transaction(async (tx) => {
      const [payment] = await tx.select().from(midtransPayments)
        .where(eq(midtransPayments.orderId, notification.order_id)).for('update')
      if (!payment) return { found: false as const }
      if (!midtransAmountMatches(notification.gross_amount, payment.amount)) return { amountMismatch: true as const }

      // Status terminal tidak dapat dibuka kembali oleh notifikasi non-pembayaran yang terlambat.
      if (['PAID', 'EXPIRED', 'FAILED'].includes(payment.status) && nextStatus !== 'PAID') {
        return { found: true as const, autoApprove: false }
      }
      if (payment.status === 'PAID') return { found: true as const, autoApprove: false }

      await tx.update(midtransPayments).set({
        status: nextStatus,
        transactionId: notification.transaction_id || null,
        paymentType: notification.payment_type || null,
        updatedAt: new Date(),
      }).where(eq(midtransPayments.id, payment.id))
      if (nextStatus !== 'PAID') return { found: true as const, autoApprove: false }

      const [registration] = await tx.select().from(slotRegistrations)
        .where(eq(slotRegistrations.id, payment.registrationId)).for('update')
      if (!registration || registration.status === 'DITERIMA') return { found: true as const, autoApprove: false }

      if (registration.status === 'MENUNGGU_BUKTI' || registration.status === 'KEDALUWARSA') {
        const now = new Date()
        const slotStillHeld = registration.status === 'MENUNGGU_BUKTI'
          && registration.heldUntil !== null
          && registration.heldUntil.getTime() > now.getTime()
        await tx.update(slotRegistrations).set({
          status: 'MENUNGGU_VERIFIKASI',
          heldUntil: null,
          overQuota: !slotStillHeld,
          proofSentAt: now,
          updatedAt: now,
        }).where(eq(slotRegistrations.id, registration.id))
        return { found: true as const, autoApprove: slotStillHeld, overQuotaPaid: !slotStillHeld, registrationId: registration.id }
      }
      if (registration.status === 'MENUNGGU_VERIFIKASI') {
        return { found: true as const, autoApprove: true, registrationId: registration.id }
      }
      return { found: true as const, autoApprove: false }
    })

    if ('found' in outcome && !outcome.found) {
      console.warn('Midtrans notification order not found:', notification.order_id)
      return NextResponse.json({ error: 'Order tidak ditemukan.' }, { status: 404 })
    }
    if ('amountMismatch' in outcome && outcome.amountMismatch) {
      console.error('Midtrans notification amount mismatch:', notification.order_id)
      return NextResponse.json({ error: 'Nominal transaksi tidak cocok.' }, { status: 400 })
    }
    if ('autoApprove' in outcome && outcome.autoApprove && 'registrationId' in outcome && outcome.registrationId) {
      try {
        await decideRegistration(outcome.registrationId, 'TERIMA', 'midtrans-notification')
      } catch (error) {
        console.error('Midtrans paid but registration needs admin review:', error)
      }
    }
    if ('overQuotaPaid' in outcome && outcome.overQuotaPaid && 'registrationId' in outcome && outcome.registrationId) {
      await autoMoveAndApprove(outcome.registrationId, 'midtrans-pindah-otomatis')
    }
    return NextResponse.json({ status: 'OK' }, { status: 200 })
  } catch (error) {
    console.error('Midtrans notification processing failed:', error)
    return NextResponse.json({ error: 'Notifikasi belum dapat diproses.' }, { status: 500 })
  }
}
