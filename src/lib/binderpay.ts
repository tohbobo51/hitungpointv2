import { createHash, createSign, createVerify, randomUUID, timingSafeEqual } from 'crypto'

const OFFICIAL_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----\nMIGeMA0GCSqGSIb3DQEBAQUAA4GMADCBiAKBgFrwP/Z0jbvKf3UA+t5fEktQ7GCu\nR9mnE1PMhArtYfSFUMXSxPwOARXBASzaDVf8tDReLtvvhFIS34GKERYnT2h7Sn78\ndpGqdFMVc/RABtXJTO7fKjV9xD84/JQwCTg8MZOiUtak8ddZiTGFmrGs4hFrQP2P\nGM43qkTjMClXhLZ1AgMBAAE=\n-----END PUBLIC KEY-----`

export const BINDERPAY_PAYMENT_EXPIRY_MINUTES = 5

export interface BinderPayConfig {
  partnerId: string
  privateKey: string
  publicKey: string
  channelId: string
  callbackPath: string
  apiBase: string
}

function pem(value: string): string {
  return value.replace(/\\n/g, '\n').trim()
}

export function getBinderPayConfig(): BinderPayConfig {
  const partnerId = process.env.BINDERPAY_PARTNER_ID?.trim()
  const privateKey = process.env.BINDERPAY_PRIVATE_KEY
  if (!partnerId || !privateKey) throw new Error('BinderPay partner ID and private key are required')
  const mode = process.env.BINDERPAY_MODE?.trim().toLowerCase()
  return {
    partnerId,
    privateKey: pem(privateKey),
    publicKey: pem(process.env.BINDERPAY_PUBLIC_KEY || OFFICIAL_PUBLIC_KEY),
    channelId: process.env.BINDERPAY_CHANNEL_ID?.trim() || 'WEB',
    callbackPath: process.env.BINDERPAY_CALLBACK_PATH?.trim() || '/v1.0/payment-links',
    apiBase: mode === 'sandbox' ? 'https://api-sandbox.binderpay.id' : 'https://api.binderpay.id',
  }
}

/** Format persis seperti contoh dokumentasi BinderPay: ISO8601 tanpa milidetik, offset +00:00. */
export function binderPayTimestamp(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, '+00:00')
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}
function signValue(value: string, privateKey: string): string {
  const signer = createSign('RSA-SHA256')
  signer.update(value, 'utf8')
  signer.end()
  return signer.sign(privateKey, 'base64')
}
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export interface CreateBinderPayPaymentInput {
  externalId: string
  title: string
  description: string
  amount: number
  name: string
  email?: string
  phone?: string
  redirectUrl: string
  callbackUrl: string
  expiryMinutes?: number
}

export async function createBinderPayPayment(input: CreateBinderPayPaymentInput): Promise<{ linkId: string; paymentUrl: string; status?: string }> {
  const config = getBinderPayConfig()
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('BinderPay amount must be a positive integer')
  const body: Record<string, unknown> = {
    external_id: input.externalId || randomUUID(),
    title: input.title,
    description: input.description,
    amount: input.amount,
    fee_customer: 0,
    customer: {
      name: input.name,
      ...(input.email ? { email: input.email } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
    },
    expiry_minutes: input.expiryMinutes ?? BINDERPAY_PAYMENT_EXPIRY_MINUTES,
    redirect_url: input.redirectUrl,
    callback_url: input.callbackUrl,
  }
  const bodyRaw = JSON.stringify(body)
  const timestamp = binderPayTimestamp()
  const path = '/v1.0/payment-links'
  const signature = signValue(`POST:${path}:${sha256Hex(bodyRaw)}:${timestamp}`, config.privateKey)
  const response = await fetch(`${config.apiBase}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TIMESTAMP': timestamp,
      'X-SIGNATURE': signature,
      'X-PARTNER-ID': config.partnerId,
      'X-EXTERNAL-ID': body.external_id as string,
      'CHANNEL-ID': config.channelId,
    },
    body: bodyRaw,
  })
  const result = await response.json().catch(() => null) as {
    responseCode?: string
    responseMessage?: string
    data?: { link_id?: unknown; external_id?: unknown; status?: unknown; payment_url?: unknown; expired_at?: unknown }
  } | null
  if (!response.ok || result?.responseCode !== '2006000' || !result.data) {
    const responseMessage = typeof result?.responseMessage === 'string'
      ? result.responseMessage.replace(/[\r\n]+/g, ' ').slice(0, 200)
      : ''
    throw new Error(`BinderPay link creation failed (${response.status}${result?.responseCode ? `/${result.responseCode}` : ''})${responseMessage ? `: ${responseMessage}` : ''}`)
  }
  const linkId = typeof result.data.link_id === 'string' ? result.data.link_id : ''
  const paymentUrl = typeof result.data.payment_url === 'string' ? result.data.payment_url : ''
  let checkout: URL
  try { checkout = new URL(paymentUrl) } catch { throw new Error('BinderPay returned an invalid checkout URL') }
  if (checkout.protocol !== 'https:' || !['binderpay.id', 'www.binderpay.id'].includes(checkout.hostname.toLowerCase())) {
    throw new Error('BinderPay returned an untrusted checkout URL')
  }
  if (!linkId) throw new Error('BinderPay response did not contain a link ID')
  return { linkId, paymentUrl, ...(typeof result.data.status === 'string' ? { status: result.data.status } : {}) }
}

export function verifyBinderPayCallback(rawBody: string, headers: { timestamp: string; signature: string; partnerId: string; externalId: string }, config: BinderPayConfig = getBinderPayConfig(), nowMs = Date.now()): boolean {
  if (!headers.timestamp || !headers.signature || !headers.partnerId || !headers.externalId) return false
  if (!safeEqual(headers.partnerId, config.partnerId)) return false
  const parsed = Date.parse(headers.timestamp)
  if (!Number.isFinite(parsed) || Math.abs(nowMs - parsed) > 300_000) return false
  const signed = `POST:${config.callbackPath}:${sha256Hex(rawBody)}:${headers.timestamp}`
  try {
    const verifier = createVerify('RSA-SHA256')
    verifier.update(signed, 'utf8')
    verifier.end()
    return verifier.verify(config.publicKey, headers.signature, 'base64')
  } catch {
    return false
  }
}

export interface BinderPayLinkStatus {
  linkId: string
  externalId: string
  status: string
  amount: number | null
}

/**
 * Cek aktif status payment link (GET /v1.0/payment-links/{link_id}).
 * Dipakai sebagai cadangan bila callback tidak sampai. Gagal = null (tidak pernah melempar).
 */
export async function fetchBinderPayLinkStatus(linkId: string): Promise<BinderPayLinkStatus | null> {
  try {
    const config = getBinderPayConfig()
    const path = `/v1.0/payment-links/${encodeURIComponent(linkId)}`
    const timestamp = binderPayTimestamp()
    const signature = signValue(`GET:${path}:${sha256Hex('')}:${timestamp}`, config.privateKey)
    const response = await fetch(`${config.apiBase}${path}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-TIMESTAMP': timestamp,
        'X-SIGNATURE': signature,
        'X-PARTNER-ID': config.partnerId,
        'X-EXTERNAL-ID': randomUUID(),
        'CHANNEL-ID': config.channelId,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
    const result = await response.json().catch(() => null) as { data?: Record<string, unknown> } | null
    if (!response.ok || !result?.data) {
      console.warn(`BinderPay status check failed (HTTP ${response.status})`)
      return null
    }
    const data = result.data
    const rawAmount = data.amount ?? data.total_amount
    const amount = typeof rawAmount === 'number' ? rawAmount : typeof rawAmount === 'string' && /^\d+(?:\.0+)?$/.test(rawAmount) ? Number(rawAmount) : null
    return {
      linkId,
      externalId: typeof data.external_id === 'string' ? data.external_id : '',
      status: typeof data.status === 'string' ? data.status.toLowerCase() : '',
      amount,
    }
  } catch (error) {
    console.warn('BinderPay status check error:', error instanceof Error ? error.message : 'unknown')
    return null
  }
}
