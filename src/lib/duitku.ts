import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface DuitkuConfig {
  merchantCode: string
  apiKey: string
  mode: 'sandbox' | 'production'
}

export interface DuitkuCreateInvoiceInput {
  amount: number
  merchantOrderId: string
  productDetails: string
  email: string
  customerVaName: string
  callbackUrl: string
  returnUrl: string
  expiryPeriod?: number
}

export interface DuitkuInvoiceResponse {
  merchantCode: string
  reference: string
  paymentUrl: string
  statusCode: string
  statusMessage: string
}

export interface DuitkuCallback {
  merchantCode: string
  amount: string
  merchantOrderId: string
  reference: string
  paymentCode: string
  resultCode: string
  signature: string
  publisherOrderId: string
}

export function getDuitkuConfig(): DuitkuConfig {
  const merchantCode = process.env.DUITKU_MERCHANT_CODE?.trim()
  const apiKey = process.env.DUITKU_API_KEY?.trim()
  if (!merchantCode || !apiKey) throw new Error('DUITKU_MERCHANT_CODE dan DUITKU_API_KEY belum dikonfigurasi.')
  return {
    merchantCode,
    apiKey,
    mode: process.env.DUITKU_MODE?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox',
  }
}

function getApiUrl(mode: DuitkuConfig['mode']): string {
  return mode === 'production'
    ? 'https://api-prod.duitku.com/api/merchant/createInvoice'
    : 'https://api-sandbox.duitku.com/api/merchant/createInvoice'
}

export async function createDuitkuInvoice(input: DuitkuCreateInvoiceInput): Promise<DuitkuInvoiceResponse> {
  const config = getDuitkuConfig()
  const payload = {
    paymentAmount: input.amount,
    merchantOrderId: input.merchantOrderId,
    productDetails: input.productDetails.slice(0, 255),
    email: input.email,
    customerVaName: input.customerVaName.slice(0, 20),
    callbackUrl: input.callbackUrl,
    returnUrl: input.returnUrl,
    expiryPeriod: input.expiryPeriod ?? 10,
  }
  const timestamp = Date.now().toString()
  const body = JSON.stringify(payload)
  const bodyHash = createHash('sha256').update(body).digest('hex')
  const stringToSign = `${config.merchantCode}${timestamp}${bodyHash}`
  const signature = createHmac('sha256', config.apiKey).update(stringToSign).digest('hex')
  const response = await fetch(getApiUrl(config.mode), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-duitku-timestamp': timestamp,
      'x-duitku-signature': signature,
      'x-duitku-merchantcode': config.merchantCode,
      'x-duitku-signature-version': '2',
    },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const result = await response.json().catch(() => null) as Partial<DuitkuInvoiceResponse> | null
  if (!response.ok || !result || result.statusCode !== '00' || !result.reference || !result.paymentUrl) {
    const providerMessage = typeof result?.statusMessage === 'string' ? result.statusMessage : `HTTP ${response.status}`
    throw new Error(`Duitku gagal membuat invoice (${providerMessage}).`)
  }
  const url = new URL(result.paymentUrl)
  if (url.protocol !== 'https:') throw new Error('Duitku mengembalikan URL pembayaran yang tidak aman.')
  return result as DuitkuInvoiceResponse
}

export function verifyDuitkuCallback(callback: DuitkuCallback, config = getDuitkuConfig()): boolean {
  if (!callback.merchantCode || !callback.amount || !callback.merchantOrderId || !callback.signature) return false
  if (callback.merchantCode !== config.merchantCode) return false
  const stringToSign = [
    callback.merchantCode,
    callback.amount,
    callback.merchantOrderId,
    callback.reference ?? '',
    callback.paymentCode ?? '',
    callback.resultCode ?? '',
    callback.publisherOrderId ?? '',
  ].join('')
  const expected = createHmac('sha256', config.apiKey).update(stringToSign).digest()
  let received: Buffer
  try {
    received = Buffer.from(callback.signature, 'hex')
  } catch {
    return false
  }
  return received.length === expected.length && timingSafeEqual(received, expected)
}
