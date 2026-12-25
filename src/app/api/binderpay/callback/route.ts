import { NextRequest, NextResponse } from 'next/server'
import { getBinderPayConfig, mapQrisStatus, rupiahFrom, verifyBinderPayCallback } from '@/lib/binderpay'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { mapBinderPayStatus, settleBinderPayment } from '@/lib/binderpay-settle'
import { confirmBinderPayByExternalId } from '@/lib/binderpay-reconcile'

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
  const QRIS_PATH = '/v1.0/qr/qr-mpm-notify'
  const isQrisSignature = verifyBinderPayCallback(raw, headers, config, Date.now(), QRIS_PATH)
  if (!isQrisSignature && !verifyBinderPayCallback(raw, headers, config)) return NextResponse.json({ error: 'Signature tidak valid.' }, { status: 401 })

  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid body')
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 })
  }
  if (isQrisSignature && typeof body.originalPartnerReferenceNo === 'string') {
    // Notifikasi QRIS (SNAP). Balasan wajib HTTP 200 + responseCode 2005200 agar tidak dikirim ulang.
    const qrisReply = { responseCode: '2005200', responseMessage: 'success' }
    const qrisExternalId = body.originalPartnerReferenceNo.trim()
    const qrisStatus = mapQrisStatus(stringField(body.latestTransactionStatus))
    if (!qrisExternalId || !headers.externalId) return NextResponse.json({ error: 'External ID tidak valid.' }, { status: 400 })
    if (qrisStatus === 'PENDING') return NextResponse.json(qrisReply, { status: 200 })
    try {
      const result = await settleBinderPayment(qrisExternalId, qrisStatus, rupiahFrom(body.amount), headers.externalId, 'binderpay-qris-callback')
      if (result.kind === 'notFound') return NextResponse.json({ error: 'Pembayaran tidak ditemukan.' }, { status: 404 })
      if (result.kind === 'amountMismatch') return NextResponse.json({ error: 'Nominal transaksi tidak cocok.' }, { status: 400 })
      return NextResponse.json(qrisReply, { status: 200 })
    } catch (error) {
      console.error('BinderPay QRIS callback processing failed:', error)
      return NextResponse.json({ error: 'Callback belum dapat diproses.' }, { status: 500 })
    }
  }
  const payload = body.data && typeof body.data === 'object' && !Array.isArray(body.data)
    ? body.data as Record<string, unknown> : body
  const externalId = stringField(payload.external_id ?? body.external_id)
  // Header X-EXTERNAL-ID adalah identifier unik per callback; payload external_id adalah order merchant.
  if (!externalId || !headers.externalId) {
    return NextResponse.json({ error: 'External ID tidak valid.' }, { status: 400 })
  }

  const rawStatus = stringField(payload.status ?? body.status ?? payload.event ?? body.event).toLowerCase()
  const nextStatus = mapBinderPayStatus(rawStatus)
  const currency = payload.currency ?? body.currency
  if (currency !== undefined && currency !== 'IDR') return NextResponse.json({ error: 'Mata uang transaksi tidak valid.' }, { status: 400 })
  if (!nextStatus) return NextResponse.json({ status: 'IGNORED' }, { status: 200 })
  const callbackAmount = payload.amount !== undefined ? amountValue(payload.amount)
    : payload.total_amount !== undefined ? amountValue(payload.total_amount) : NaN

  try {
    let finalStatus = nextStatus
    let finalAmount: number | null = Number.isFinite(callbackAmount) ? callbackAmount : null
    if (finalAmount === null && nextStatus === 'PAID') {
      // Webhook payment link tidak membawa nominal: konfirmasi status & nominal langsung ke API BinderPay.
      const confirmed = await confirmBinderPayByExternalId(externalId)
      if (!confirmed || confirmed.status !== 'PAID') return NextResponse.json({ error: 'Status pembayaran belum dapat dikonfirmasi.' }, { status: 503 })
      finalStatus = 'PAID'
      finalAmount = confirmed.amount
    }
    const result = await settleBinderPayment(externalId, finalStatus, finalAmount, headers.externalId, 'binderpay-callback')
    if (result.kind === 'notFound') return NextResponse.json({ error: 'Pembayaran tidak ditemukan.' }, { status: 404 })
    if (result.kind === 'amountMismatch') return NextResponse.json({ error: 'Nominal transaksi tidak cocok.' }, { status: 400 })
    return NextResponse.json({ status: 'OK' }, { status: 200 })
  } catch (error) {
    console.error('BinderPay callback processing failed:', error)
    return NextResponse.json({ error: 'Callback belum dapat diproses.' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: 'POST' } })
}
