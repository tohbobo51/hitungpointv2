import { eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getBinderPayConfig, verifyBinderPayCallback } from '@/lib/binderpay'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { binderpayPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { autoMoveAndApprove, decideRegistration } from '@/lib/slot-service'

export const dynamic = 'force-dynamic'

const stringField = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const amountValue = (value: unknown): number => typeof value === 'number' ? value : typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value) ? Number(value) : NaN

export async function POST(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Database belum siap.' }, { status: 503 })

  let config
  try { config = getBinderPayConfig() } catch { return NextResponse.json({ error: 'BinderPay belum dikonfigurasi.' }, { status: 503 }) }
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > 16_384) return NextResponse.json({ error: 'Payload terlalu besar.' }, { status: 413 })

  const headers = {
    timestamp: request.headers.get('x-timestamp') ?? '',
    signature: request.headers.get('x-signature') ?? '',
    partnerId: request.headers.get('x-partner-id') ?? '',
    externalId: request.headers.get('x-external-id') ?? '',
  }
  if (!verifyBinderPayCallback(raw, headers, config)) return NextResponse.json({ error: 'Signature tidak valid.' }, { status: 401 })

  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid body')
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 })
  }
  const payload = body.data && typeof body.data === 'object' && !Array.isArray(body.data)
    ? body.data as Record<string, unknown> : body
  const externalId = stringField(payload.external_id ?? body.external_id)
  // Header X-EXTERNAL-ID adalah identifier unik per callback; payload external_id adalah order merchant.
  if (!externalId || !headers.externalId) {
    return NextResponse.json({ error: 'External ID tidak valid.' }, { status: 400 })
  }

  const rawStatus = stringField(payload.status ?? body.status ?? payload.event ?? body.event).toLowerCase()
  const nextStatus: 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED' | null =
    ['paid', 'success', 'successful', 'settlement', 'settled'].includes(rawStatus) ? 'PAID'
      : rawStatus === 'pending' ? 'PENDING'
        : rawStatus === 'expired' ? 'EXPIRED'
          : ['cancelled', 'canceled', 'failed'].includes(rawStatus) ? 'FAILED' : null

  try {
    const outcome = await sessionDb.transaction(async (tx) => {
      const [payment] = await tx.select().from(binderpayPayments)
        .where(eq(binderpayPayments.externalId, externalId)).for('update')
      if (!payment) return { notFound: true as const }
      const callbackAmount = payload.amount !== undefined ? amountValue(payload.amount)
        : payload.total_amount !== undefined ? amountValue(payload.total_amount) : NaN
      if (!Number.isSafeInteger(callbackAmount) || callbackAmount !== payment.amount) return { amountMismatch: true as const }
      const currency = payload.currency ?? body.currency
      if (currency !== undefined && currency !== 'IDR') return { currencyMismatch: true as const }
      if (!nextStatus) return { ignored: true as const }

      // Do not let delayed non-payment events reopen any terminal state.
      if (['PAID', 'EXPIRED', 'FAILED'].includes(payment.status) && nextStatus !== 'PAID') return { ok: true as const }
      if (payment.status === 'PAID') return { ok: true as const }
      await tx.update(binderpayPayments).set({
        status: nextStatus,
        callbackExternalId: headers.externalId,
        updatedAt: new Date(),
      }).where(eq(binderpayPayments.id, payment.id))
      if (nextStatus !== 'PAID') return { ok: true as const }

      const [registration] = await tx.select().from(slotRegistrations)
        .where(eq(slotRegistrations.id, payment.registrationId)).for('update')
      if (!registration || registration.status === 'DITERIMA') return { ok: true as const }
      if (registration.status === 'MENUNGGU_BUKTI' || registration.status === 'KEDALUWARSA') {
        const now = new Date()
        const slotStillHeld = registration.status === 'MENUNGGU_BUKTI'
          && registration.heldUntil !== null
          && registration.heldUntil.getTime() > now.getTime()
        await tx.update(slotRegistrations).set({
          status: 'MENUNGGU_VERIFIKASI', heldUntil: null, overQuota: !slotStillHeld,
          proofSentAt: now, updatedAt: now,
        }).where(eq(slotRegistrations.id, registration.id))
        return { ok: true as const, autoApprove: slotStillHeld, overQuotaPaid: !slotStillHeld, registrationId: registration.id }
      }
      if (registration.status === 'MENUNGGU_VERIFIKASI') return { ok: true as const, autoApprove: true, registrationId: registration.id }
      return { ok: true as const }
    })

    if ('notFound' in outcome) return NextResponse.json({ error: 'Pembayaran tidak ditemukan.' }, { status: 404 })
    if ('amountMismatch' in outcome) return NextResponse.json({ error: 'Nominal transaksi tidak cocok.' }, { status: 400 })
    if ('currencyMismatch' in outcome) return NextResponse.json({ error: 'Mata uang transaksi tidak valid.' }, { status: 400 })
    if ('ignored' in outcome) return NextResponse.json({ status: 'IGNORED' }, { status: 200 })
    if ('autoApprove' in outcome && outcome.autoApprove && outcome.registrationId) {
      try { await decideRegistration(outcome.registrationId, 'TERIMA', 'binderpay-callback') }
      catch (error) { console.error('BinderPay paid; registration approval requires retry:', error) }
    }
    if ('overQuotaPaid' in outcome && outcome.overQuotaPaid && outcome.registrationId) {
      await autoMoveAndApprove(outcome.registrationId, 'binderpay-callback')
    }
    return NextResponse.json({ status: 'OK' }, { status: 200 })
  } catch (error) {
    console.error('BinderPay callback processing failed:', error)
    return NextResponse.json({ error: 'Callback belum dapat diproses.' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: 'POST' } })
}
