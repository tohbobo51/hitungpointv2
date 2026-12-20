import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface IpaymuConfig { va: string; apiKey: string; mode: 'sandbox' | 'production' }
export interface IpaymuCreateInput { amount: number; referenceId: string; teamName: string; email?: string; phone?: string; returnUrl: string; notifyUrl: string; cancelUrl: string; expired?: number }
export interface IpaymuResponse { Status: number; Data?: { SessionID?: string; Url?: string }; Message?: string }

export function getIpaymuConfig(): IpaymuConfig {
  const va = process.env.IPAYMU_VA?.trim()
  const apiKey = process.env.IPAYMU_API_KEY?.trim()
  if (!va || !apiKey) throw new Error('IPAYMU_VA dan IPAYMU_API_KEY wajib dikonfigurasi.')
  return { va, apiKey, mode: process.env.IPAYMU_MODE?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox' }
}

export function createIpaymuSignature(body: string, config: IpaymuConfig): string {
  const hash = createHash('sha256').update(body).digest('hex').toLowerCase()
  return createHmac('sha256', config.apiKey).update(`POST:${config.va}:${hash}:${config.apiKey}`).digest('hex')
}

export async function createIpaymuPayment(input: IpaymuCreateInput): Promise<{ url: string; sessionId: string }> {
  const config = getIpaymuConfig()
  const body = JSON.stringify({
    product: [`Pendaftaran ${input.teamName}`.slice(0, 100)], qty: [1], price: [input.amount],
    description: [`Pendaftaran ${input.referenceId}`], returnUrl: input.returnUrl, notifyUrl: input.notifyUrl,
    cancelUrl: input.cancelUrl, referenceId: input.referenceId, buyerName: input.teamName.slice(0, 100),
    buyerEmail: input.email || 'peserta@example.com', ...(input.phone ? { buyerPhone: input.phone } : {}), expired: input.expired ?? 10,
  })
  const now = new Date()
  const timestamp = [now.getUTCFullYear(), String(now.getUTCMonth() + 1).padStart(2, '0'), String(now.getUTCDate()).padStart(2, '0'), String(now.getUTCHours()).padStart(2, '0'), String(now.getUTCMinutes()).padStart(2, '0'), String(now.getUTCSeconds()).padStart(2, '0')].join('')
  const endpoint = config.mode === 'production' ? 'https://my.ipaymu.com/api/v2/payment' : 'https://sandbox.ipaymu.com/api/v2/payment'
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', va: config.va, signature: createIpaymuSignature(body, config), timestamp }, body, cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  const result = await response.json().catch(() => null) as IpaymuResponse | null
  const url = result?.Data?.Url
  const sessionId = result?.Data?.SessionID
  if (!response.ok || result?.Status !== 200 || !url || !sessionId) throw new Error(`iPaymu gagal membuat pembayaran (HTTP ${response.status}${result?.Message ? `: ${result.Message}` : ''}).`)
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !['ipaymu.com', 'www.ipaymu.com', 'sandbox.ipaymu.com', 'my.ipaymu.com'].some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))) throw new Error('iPaymu mengembalikan URL checkout yang tidak aman.')
  return { url, sessionId }
}

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(key => `${JSON.stringify(key)}:${sortedJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Normalize callback types exactly as documented before sorting and signing. */
export function normalizeIpaymuCallback(raw: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {}
  for (const [key, input] of Object.entries(raw)) {
    if (key === 'signature') continue
    if (['trx_id', 'status_code', 'transaction_status_code', 'paid_off'].includes(key)) {
      const parsed = typeof input === 'number' ? input : typeof input === 'string' && /^-?\d+$/.test(input) ? Number(input) : NaN
      normalized[key] = Number.isSafeInteger(parsed) ? parsed : input
    } else if (key === 'is_escrow') {
      normalized[key] = input === true || input === 1 || input === '1' || input === 'true'
    } else if (key === 'additional_info') {
      normalized[key] = input === '[]' || input == null ? [] : input
    } else {
      normalized[key] = input == null ? '' : String(input)
    }
  }
  if (!Object.prototype.hasOwnProperty.call(normalized, 'additional_info')) normalized.additional_info = []
  return normalized
}

export function parseIpaymuCallbackBody(raw: string, contentType: string): Record<string, unknown> | null {
  try {
    if (contentType.toLowerCase().includes('application/json')) {
      const parsed: unknown = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? normalizeIpaymuCallback(parsed as Record<string, unknown>) : null
    }
    const params = new URLSearchParams(raw)
    if (!params.size) return null
    const object: Record<string, unknown> = {}
    for (const [key, value] of params) object[key] = value
    return normalizeIpaymuCallback(object)
  } catch {
    return null
  }
}

/** PHP json_encode escapes "/" as "\/" and non-ASCII as \uXXXX; iPaymu signs that exact string. */
function phpStyleJson(json: string): string {
  return json.replace(/\//g, '\\/').replace(/[\u0080-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function signatureMatches(payload: string, key: string, received: Buffer): boolean {
  const expected = createHmac('sha256', key).update(payload).digest()
  return received.length === expected.length && timingSafeEqual(received, expected)
}

/**
 * Verifies X-Signature. The secret is the merchant VA, but some iPaymu accounts sign with the
 * API key, and the JSON may be serialized PHP-style (escaped slashes), so each combination is tried.
 */
export function verifyIpaymuCallback(body: Record<string, unknown>, signature: string, va: string, apiKey?: string): boolean {
  if (!signature || !va) return false
  let received: Buffer
  try { received = Buffer.from(signature.trim(), 'hex') } catch { return false }
  const plain = sortedJson(body)
  const payloads = [plain, phpStyleJson(plain)]
  const keys = [va, ...(apiKey ? [apiKey] : [])]
  return keys.some(key => payloads.some(payload => signatureMatches(payload, key, received)))
}
