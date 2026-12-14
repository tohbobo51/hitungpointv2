import { createHash, timingSafeEqual } from 'node:crypto'

export interface MidtransConfig {
  serverKey: string
  mode: 'sandbox' | 'production'
}

export interface MidtransSnapInput {
  amount: number
  orderId: string
  teamName: string
  email: string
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
    mode: process.env.MIDTRANS_MODE?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox',
  }
}

function getSnapUrl(mode: MidtransConfig['mode']): string {
  return mode === 'production'
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions'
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
    customer_details: {
      first_name: input.teamName.slice(0, 45),
      email: input.email,
    },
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
  if (!notification.order_id || !notification.status_code || !notification.gross_amount || !notification.signature_key) return false
  const expected = createHash('sha512')
    .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${config.serverKey}`)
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
