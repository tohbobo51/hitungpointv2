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

export function verifyBinderPayCallback(rawBody: string, headers: { timestamp: string; signature: string; partnerId: string; externalId: string }, config: BinderPayConfig = getBinderPayConfig(), nowMs = Date.now(), path: string = config.callbackPath): boolean {
  if (!headers.timestamp || !headers.signature || !headers.partnerId || !headers.externalId) return false
  if (!safeEqual(headers.partnerId, config.partnerId)) return false
  const parsed = Date.parse(headers.timestamp)
  if (!Number.isFinite(parsed) || Math.abs(nowMs - parsed) > 300_000) return false
  const signed = `POST:${path}:${sha256Hex(rawBody)}:${headers.timestamp}`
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

// ---------------------------------------------------------------------------
// QRIS dinamis (SNAP): tampil langsung di web tanpa membuka halaman BinderPay
// ---------------------------------------------------------------------------

/** Cari nilai pertama dengan nama kunci tertentu di objek bersarang. */
function pickDeep(source: unknown, key: string, depth = 0): unknown {
  if (!source || typeof source !== 'object' || depth > 4) return undefined
  const record = source as Record<string, unknown>
  if (key in record && record[key] !== undefined && record[key] !== null) return record[key]
  for (const value of Object.values(record)) {
    const found = pickDeep(value, key, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

/** "3000.00" | 3000 | { value: "3000.00" } -> 3000 */
export function rupiahFrom(value: unknown): number | null {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>).value : value
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN
  return Number.isFinite(parsed) ? Math.round(parsed) : null
}

function jakartaIso(date: Date): string {
  return new Date(date.getTime() + 7 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+07:00')
}

async function signedPost(path: string, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const config = getBinderPayConfig()
  const bodyRaw = JSON.stringify(body)
  const timestamp = binderPayTimestamp()
  const response = await fetch(`${config.apiBase}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TIMESTAMP': timestamp,
      'X-SIGNATURE': signValue(`POST:${path}:${sha256Hex(bodyRaw)}:${timestamp}`, config.privateKey),
      'X-PARTNER-ID': config.partnerId,
      'X-EXTERNAL-ID': randomUUID(),
      'CHANNEL-ID': config.channelId,
    },
    body: bodyRaw,
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  return { status: response.status, json: await response.json().catch(() => null) as Record<string, unknown> | null }
}

export interface BinderPayQris {
  qrUrl: string
  qrContent: string
  totalAmount: number
  feeAmount: number
  expiredAt: Date
  contractId: string | null
}

export async function createBinderPayQris(input: { externalId: string; amount: number; description: string; validityMinutes: number }): Promise<BinderPayQris> {
  if (!Number.isSafeInteger(input.amount) || input.amount < 100) throw new Error('Nominal QRIS minimal Rp100')
  const expiresAt = new Date(Date.now() + input.validityMinutes * 60_000)
  const { status, json } = await signedPost('/v1.0/qr/qr-mpm-generate', {
    partnerReferenceNo: input.externalId,
    amount: { value: `${input.amount}.00`, currency: 'IDR' },
    validityPeriod: jakartaIso(expiresAt),
    additionalInfo: { isStatic: false, description: input.description.slice(0, 255) },
  })
  const code = typeof json?.responseCode === 'string' ? json.responseCode : ''
  if (status !== 200 || code !== '2004700') {
    const message = typeof json?.responseMessage === 'string' ? json.responseMessage.replace(/[\r\n]+/g, ' ').slice(0, 200) : ''
    throw new Error(`BinderPay QRIS creation failed (${status}${code ? `/${code}` : ''})${message ? `: ${message}` : ''}`)
  }
  const qrUrl = typeof pickDeep(json, 'qrUrl') === 'string' ? pickDeep(json, 'qrUrl') as string : ''
  const qrContent = typeof pickDeep(json, 'qrContent') === 'string' ? pickDeep(json, 'qrContent') as string : ''
  if (!qrContent && !qrUrl) throw new Error('BinderPay QRIS response did not contain a QR')
  if (qrUrl) {
    let parsed: URL
    try { parsed = new URL(qrUrl) } catch { throw new Error('BinderPay returned an invalid QR URL') }
    if (parsed.protocol !== 'https:' || !(parsed.hostname === 'binderpay.id' || parsed.hostname.endsWith('.binderpay.id'))) throw new Error('BinderPay returned an untrusted QR URL')
  }
  const fee = rupiahFrom(pickDeep(json, 'feeAmount')) ?? 0
  const total = rupiahFrom(json?.amount) ?? input.amount
  const expiredRaw = pickDeep(json, 'expiredAt')
  const parsedExpiry = typeof expiredRaw === 'string' ? new Date(expiredRaw) : null
  const providerExpiry = parsedExpiry && Number.isFinite(parsedExpiry.getTime()) ? parsedExpiry.getTime() : expiresAt.getTime()
  const contract = pickDeep(json, 'contractId')
  return {
    qrUrl, qrContent,
    totalAmount: total,
    feeAmount: fee,
    expiredAt: new Date(Math.min(providerExpiry, expiresAt.getTime())),
    contractId: typeof contract === 'string' ? contract : null,
  }
}

/** Cek status QRIS. Mengembalikan null bila tidak bisa dipastikan (tidak pernah melempar). */
export async function queryBinderPayQris(externalId: string, contractId: string | null): Promise<{ statusCode: string; amount: number | null } | null> {
  try {
    const { status, json } = await signedPost('/v1.0/qr/qr-mpm-query', {
      originalPartnerReferenceNo: externalId,
      serviceCode: '47',
      additionalInfo: contractId ? { contractId } : {},
    })
    if (status !== 200 || !json) { console.warn(`BinderPay QRIS query failed (HTTP ${status})`); return null }
    const code = pickDeep(json, 'latestTransactionStatus')
    if (typeof code !== 'string') return null
    return { statusCode: code, amount: rupiahFrom(json.amount ?? pickDeep(json, 'paidAmount')) }
  } catch (error) {
    console.warn('BinderPay QRIS query error:', error instanceof Error ? error.message : 'unknown')
    return null
  }
}

/** 00 sukses -> PAID; 05 batal/06 gagal -> FAILED; lainnya masih menunggu. */
export function mapQrisStatus(code: string): 'PAID' | 'FAILED' | 'PENDING' {
  if (code === '00') return 'PAID'
  if (code === '05' || code === '06') return 'FAILED'
  return 'PENDING'
}
