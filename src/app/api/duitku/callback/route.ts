import { and, eq, ne } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getDuitkuConfig, verifyDuitkuCallback, type DuitkuCallback } from '@/lib/duitku'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { duitkuPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { autoMoveAndApprove, decideRegistration } from '@/lib/slot-service'

export const dynamic = 'force-dynamic'

function text(form: URLSearchParams, key: string): string {
  return (form.get(key) ?? '').trim()
}

export async function POST(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) {
    console.error('Duitku callback database schema is unavailable:', schema.error)
    return NextResponse.json({ error: 'Database belum siap.' }, { status: 503 })
  }

  let config
  try {
    config = getDuitkuConfig()
  } catch {
    return NextResponse.json({ error: 'Duitku belum dikonfigurasi.' }, { status: 503 })
  }

  const raw = await request.text()
  if (raw.length > 16_384) return NextResponse.json({ error: 'Payload terlalu besar.' }, { status: 413 })
  const form = new URLSearchParams(raw)
  const callback: DuitkuCallback = {
    merchantCode: text(form, 'merchantCode'),
    amount: text(form, 'amount'),
    merchantOrderId: text(form, 'merchantOrderId'),
    reference: text(form, 'reference'),
    paymentCode: text(form, 'paymentCode'),
    resultCode: text(form, 'resultCode'),
    signature: text(form, 'signature'),
    publisherOrderId: text(form, 'publisherOrderId'),
  }
  if (!verifyDuitkuCallback(callback, config)) {
    console.warn('Duitku callback rejected: invalid signature or merchant code.')
    return NextResponse.json({ error: 'Signature tidak valid.' }, { status: 401 })
  }
  if (!/^\d+$/.test(callback.amount) || !callback.merchantOrderId || !callback.reference) {
    return NextResponse.json({ error: 'Parameter transaksi tidak valid.' }, { status: 400 })
  }

  if (callback.resultCode !== '00') {
    await sessionDb.update(duitkuPayments).set({
      status: 'FAILED',
      reference: callback.reference,
      paymentCode: callback.paymentCode || null,
      updatedAt: new Date(),
    }).where(and(
      eq(duitkuPayments.merchantOrderId, callback.merchantOrderId),
      ne(duitkuPayments.status, 'PAID')
    ))
    return new NextResponse('OK', { status: 200 })
  }

  try {
    const outcome = await sessionDb.transaction(async (tx) => {
      const [payment] = await tx.select().from(duitkuPayments)
        .where(eq(duitkuPayments.merchantOrderId, callback.merchantOrderId)).for('update')
      if (!payment) return { found: false as const, autoApprove: false }
      if (String(payment.amount) !== callback.amount) return { amountMismatch: true as const, autoApprove: false }
      if (payment.reference && payment.reference !== callback.reference) return { referenceMismatch: true as const, autoApprove: false }
      if (payment.status === 'PAID') return { found: true as const, autoApprove: false }

      await tx.update(duitkuPayments).set({
        status: 'PAID',
        reference: callback.reference,
        paymentCode: callback.paymentCode || null,
        updatedAt: new Date(),
      }).where(eq(duitkuPayments.id, payment.id))

      const [registration] = await tx.select().from(slotRegistrations)
        .where(eq(slotRegistrations.id, payment.registrationId)).for('update')
      if (!registration) return { found: true as const, autoApprove: false }
      if (registration.status === 'DITERIMA') return { found: true as const, autoApprove: false }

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
      console.warn('Duitku callback order not found:', callback.merchantOrderId)
      return NextResponse.json({ error: 'Order tidak ditemukan.' }, { status: 404 })
    }
    if ('amountMismatch' in outcome && outcome.amountMismatch) {
      console.error('Duitku callback amount mismatch:', callback.merchantOrderId)
      return NextResponse.json({ error: 'Nominal transaksi tidak cocok.' }, { status: 400 })
    }
    if ('referenceMismatch' in outcome && outcome.referenceMismatch) {
      console.error('Duitku callback reference mismatch:', callback.merchantOrderId)
      return NextResponse.json({ error: 'Reference transaksi tidak cocok.' }, { status: 400 })
    }
    if ('autoApprove' in outcome && outcome.autoApprove && 'registrationId' in outcome && outcome.registrationId) {
      try {
        await decideRegistration(outcome.registrationId, 'TERIMA', 'duitku-callback')
      } catch (error) {
        // Pembayaran sudah terkonfirmasi; pendaftaran tetap menunggu tinjauan admin.
        console.error('Duitku paid but registration needs admin review:', error)
      }
    }
    if ('overQuotaPaid' in outcome && outcome.overQuotaPaid && 'registrationId' in outcome && outcome.registrationId) {
      await autoMoveAndApprove(outcome.registrationId, 'duitku-pindah-otomatis')
    }
    return new NextResponse('OK', { status: 200 })
  } catch (error) {
    console.error('Duitku callback processing failed:', error)
    return NextResponse.json({ error: 'Callback belum dapat diproses.' }, { status: 500 })
  }
}
