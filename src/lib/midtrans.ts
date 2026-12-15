import { createHash, timingSafeEqual } from 'node:crypto'

export interface MidtransConfig {
  serverKey: string
  signatureSecret?: string
  mode: 'sandbox' | 'production'
}

export interface MidtransSnapInput {
  amount: number
  orderId: string
  teamName: string
  email?: string
  notificationUrl: string
  finishUrl: string
}

export interface MidtransSnapResponse {
  token: string
  redirect_url: string
}

export interface MidtransNotification {
  order_id: string
  status_code: string
  gross_amount: string
  signature_key: string
  transaction_status: string
  transaction_id?: string
  payment_type?: string
  fraud_status?: string
  currency?: string
}

export function getMidtransConfig(): MidtransConfig {
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
  if (!serverKey) throw new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi.')
  return {
    serverKey,
    signatureSecret: process.env.MIDTRANS_SIGNATURE_SECRET_KEY?.trim() || undefined,
    mode: process.env.MIDTRANS_MODE?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox',
  }
}

function getSnapUrl(mode: MidtransConfig['mode']): string {
  return mode === 'production'
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions'
}

export class MidtransCancellationError extends Error {
  constructor(message: string, public readonly statusCode = 409) {
    super(message)
    this.name = 'MidtransCancellationError'
  }
}

export interface MidtransTransactionStatus {
  status_code?: string
  order_id?: string
  transaction_status: string
  transaction_id?: string
  payment_type?: string
  gross_amount?: string
  currency?: string
  fraud_status?: string
}

export class MidtransStatusError extends Error {
  constructor(message: string, public readonly statusCode = 502) {
    super(message)
    this.name = 'MidtransStatusError'
  }
}

export async function getMidtransTransactionStatus(orderId: string): Promise<MidtransTransactionStatus> {
  let config: MidtransConfig
  try {
    config = getMidtransConfig()
  } catch {
    throw new MidtransStatusError('Konfigurasi Midtrans belum tersedia.', 503)
  }
  const host = config.mode === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'
  const authorization = Buffer.from(`${config.serverKey}:`).toString('base64')
  let response: Response
  try {
    response = await fetch(`${host}/v2/${encodeURIComponent(orderId)}/status`, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Basic ${authorization}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new MidtransStatusError('Tidak dapat menghubungi Midtrans untuk memeriksa status transaksi.')
  }
  const result = await response.json().catch(() => null) as MidtransTransactionStatus | null
  if (response.status === 403) {
    throw new MidtransStatusError('Server Key Midtrans memerlukan izin Core API → Read untuk memeriksa status transaksi.', 503)
  }
  if (response.status === 404) {
    throw new MidtransStatusError('Midtrans belum memiliki status transaksi untuk invoice ini. Jika checkout Snap belum memilih metode pembayaran, coba lagi setelah metode dipilih.', 409)
  }
  if (!response.ok || !result?.transaction_status) {
    throw new MidtransStatusError('Midtrans belum mengembalikan status transaksi yang valid.')
  }
  if (result.order_id && result.order_id !== orderId) {
    throw new MidtransStatusError('Order ID pada respons Midtrans tidak cocok.')
  }
  return result
}

export async function cancelMidtransTransaction(orderId: string): Promise<'FAILED' | 'EXPIRED'> {
  if (!orderId || orderId.length > 100) {
    throw new MidtransCancellationError('Order ID Midtrans tidak valid.', 400)
  }

  let config: MidtransConfig
  try {
    config = getMidtransConfig()
  } catch {
    throw new MidtransCancellationError('Konfigurasi Midtrans belum tersedia. Invoice tidak dibatalkan.', 503)
  }

  const host = config.mode === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'
  const authorization = Buffer.from(`${config.serverKey}:`).toString('base64')
  let response: Response | null = null
  try {
    response = await fetch(`${host}/v2/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      headers: { accept: 'application/json', authorization: `Basic ${authorization}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
  } catch { /* Periksa status di bawah; request cancel mungkin sudah diterima provider. */ }

  const result = await response?.json().catch(() => null) as {
    status_code?: string
    transaction_status?: string
  } | null

  if (response?.status === 403) {
    throw new MidtransCancellationError('Server Key Midtrans belum memiliki izin Cancel transaction → Write. Invoice dan pendaftaran tidak dibatalkan.', 503)
  }
  if (response?.ok && result?.status_code === '200' && result.transaction_status === 'cancel') return 'FAILED'

  let statusResponse: Response
  try {
    statusResponse = await fetch(`${host}/v2/${encodeURIComponent(orderId)}/status`, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Basic ${authorization}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new MidtransCancellationError('Tidak dapat memastikan status invoice dari Midtrans. Pendaftaran dan slot tidak diubah; coba lagi atau periksa status transaksi.')
  }

  const statusResult = await statusResponse.json().catch(() => null) as {
    status_code?: string
    transaction_status?: string
  } | null
  if (statusResponse.status === 403) {
    throw new MidtransCancellationError('Server Key Midtrans perlu izin Core API → Read untuk memverifikasi status invoice. Pendaftaran dan slot tidak diubah.', 503)
  }
  if (statusResponse.status === 404) {
    throw new MidtransCancellationError('Midtrans belum menemukan transaksi pembayaran (checkout Snap mungkin belum memilih metode). Pendaftaran dan slot tidak diubah; tunggu checkout kedaluwarsa atau coba lagi.')
  }
  if (!statusResponse.ok || !statusResult?.transaction_status) {
    throw new MidtransCancellationError('Midtrans belum mengonfirmasi pembatalan atau status terminal invoice. Pendaftaran dan slot tidak diubah; periksa status transaksi lalu coba lagi.')
  }

  const transactionStatus = statusResult.transaction_status.toLowerCase()
  if (transactionStatus === 'expire') return 'EXPIRED'
  if (['cancel', 'deny', 'failure'].includes(transactionStatus)) return 'FAILED'
  if (['settlement', 'capture', 'authorize'].includes(transactionStatus)) {
    throw new MidtransCancellationError('Midtrans melaporkan invoice sudah dibayar atau tidak dapat dibatalkan. Pendaftaran dan slot tidak diubah; hubungi panitia untuk pemeriksaan.')
  }
  throw new MidtransCancellationError('Invoice masih aktif di Midtrans dan pembatalannya belum dikonfirmasi. Pendaftaran dan slot tidak diubah; coba lagi.')
}

function formatJakartaTimestamp(date: Date): string {
  const jakarta = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${jakarta.getUTCFullYear()}-${pad(jakarta.getUTCMonth() + 1)}-${pad(jakarta.getUTCDate())} ${pad(jakarta.getUTCHours())}:${pad(jakarta.getUTCMinutes())}:${pad(jakarta.getUTCSeconds())} +0700`
}

export async function createMidtransSnap(input: MidtransSnapInput): Promise<MidtransSnapResponse> {
  const config = getMidtransConfig()
  const authorization = Buffer.from(`${config.serverKey}:`).toString('base64')
  const body = {
    transaction_details: {
      order_id: input.orderId,
      gross_amount: input.amount,
    },
    item_details: [{
      id: input.orderId.slice(0, 50),
      price: input.amount,
      quantity: 1,
      name: `Pendaftaran ${input.teamName}`.slice(0, 50),
    }],
    ...(input.email ? { customer_details: {
      first_name: input.teamName.slice(0, 45),
      email: input.email,
    } } : {}),
    callbacks: { finish: input.finishUrl },
    expiry: {
      start_time: formatJakartaTimestamp(new Date()),
      unit: 'minutes',
      duration: 10,
    },
    page_expiry: {
      unit: 'minutes',
      duration: 10,
    },
  }
  const response = await fetch(getSnapUrl(config.mode), {
    method: 'POST',
    headers: {
      accept: 'application/json',
      authorization: `Basic ${authorization}`,
      'content-type': 'application/json',
      'x-append-notification': input.notificationUrl,
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const result = await response.json().catch(() => null) as Partial<MidtransSnapResponse> | null
  if (!response.ok || !result?.token || !result.redirect_url) {
    const details = result && 'error_messages' in result && Array.isArray((result as { error_messages?: unknown }).error_messages)
      ? ((result as { error_messages: unknown[] }).error_messages).filter((item): item is string => typeof item === 'string').join('; ')
      : `HTTP ${response.status}`
    throw new Error(`Midtrans gagal membuat checkout (${details || `HTTP ${response.status}`}).`)
  }
  const redirectUrl = new URL(result.redirect_url)
  if (redirectUrl.protocol !== 'https:') throw new Error('Midtrans mengembalikan URL checkout yang tidak aman.')
  const allowedHost = config.mode === 'production' ? 'app.midtrans.com' : 'app.sandbox.midtrans.com'
  if (redirectUrl.hostname !== allowedHost) throw new Error('Midtrans mengembalikan host checkout yang tidak sesuai.')
  return result as MidtransSnapResponse
}

export function verifyMidtransNotification(
  notification: MidtransNotification,
  config = getMidtransConfig(),
): boolean {
  if (!config.signatureSecret || !notification.order_id || !notification.status_code || !notification.gross_amount || !notification.signature_key) return false
  const expected = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${config.signatureSecret}`)
    .digest()
  let received: Buffer
  try {
    received = Buffer.from(notification.signature_key, 'hex')
  } catch {
    return false
  }
  return received.length === expected.length && timingSafeEqual(received, expected)
}

export function midtransAmountMatches(grossAmount: string, expectedAmount: number): boolean {
  if (!/^\d+(?:\.\d{1,2})?$/.test(grossAmount)) return false
  const [whole, fraction = ''] = grossAmount.split('.')
  const receivedCents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(receivedCents)
    && Number.isSafeInteger(expectedAmount)
    && receivedCents === expectedAmount * 100
}
