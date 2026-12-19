import { createHmac, randomBytes } from 'node:crypto'

/**
 * Klien relay OTP WhatsApp ke bot Baileys lewat Cloudflare Tunnel.
 * Env: BOTWA_RELAY_URL (https://bot.contoh.com), BOTWA_OTP_TOKEN (rahasia sama dengan di bot).
 * Opsional: BOTWA_CF_ACCESS_ID / BOTWA_CF_ACCESS_SECRET (Cloudflare Access service token).
 * Setiap request: Bearer token + HMAC-SHA256 atas `${timestamp}.${nonce}.${body}` (anti-replay).
 */

export type RelayErrorCode =
  | 'whatsapp_not_configured'
  | 'whatsapp_bot_offline'
  | 'whatsapp_not_registered'
  | 'rate_limited'
  | 'whatsapp_send_failed'

export class RelayError extends Error {
  constructor(public code: RelayErrorCode) { super(code) }
}

function config() {
  const raw = process.env.BOTWA_RELAY_URL?.trim()
  const token = process.env.BOTWA_OTP_TOKEN?.trim()
  if (!raw || !token || token.length < 32) return null
  let base: URL
  try { base = new URL(raw) } catch { return null }
  const local = base.hostname === 'localhost' || base.hostname === '127.0.0.1'
  if (base.protocol !== 'https:' && !(local && process.env.NODE_ENV !== 'production')) return null
  return { base, token }
}

export const botRelayConfigured = () => config() !== null

async function relayFetch(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number) {
  const cfg = config()
  if (!cfg) throw new RelayError('whatsapp_not_configured')
  const payload = method === 'POST' ? JSON.stringify(body) : ''
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = randomBytes(16).toString('hex')
  const signature = createHmac('sha256', cfg.token).update(`${timestamp}.${nonce}.${payload}`).digest('hex')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.token}`,
    'x-otp-timestamp': timestamp,
    'x-otp-nonce': nonce,
    'x-otp-signature': signature,
  }
  if (method === 'POST') headers['content-type'] = 'application/json'
  const accessId = process.env.BOTWA_CF_ACCESS_ID?.trim()
  const accessSecret = process.env.BOTWA_CF_ACCESS_SECRET?.trim()
  if (accessId && accessSecret) {
    headers['CF-Access-Client-Id'] = accessId
    headers['CF-Access-Client-Secret'] = accessSecret
  }
  return fetch(new URL(path, cfg.base), {
    method, headers, body: method === 'POST' ? payload : undefined,
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
  })
}

let lastOnlineAt = 0
/** Bot online? Hasil positif di-cache 5 detik agar tidak membebani tunnel. */
export async function botRelayOnline(): Promise<boolean> {
  if (Date.now() - lastOnlineAt < 5000) return true
  try {
    const res = await relayFetch('GET', '/api/web/otp/health', null, 4000)
    if (!res.ok) return false
    const data = await res.json().catch(() => null) as { online?: boolean } | null
    if (data?.online === true) { lastOnlineAt = Date.now(); return true }
    return false
  } catch (error) {
    if (error instanceof RelayError) throw error
    return false
  }
}

/** Kirim OTP lewat bot. phone = digit internasional tanpa '+' (62…). */
export async function sendOtpViaBot(phone: string, code: string, ttlMinutes = 10) {
  let res: Response
  try {
    res = await relayFetch('POST', '/api/web/otp', { phone, code, ttlMinutes }, 12000)
  } catch (error) {
    if (error instanceof RelayError) throw error
    throw new RelayError('whatsapp_bot_offline')
  }
  if (res.ok) return
  const data = await res.json().catch(() => null) as { error?: string } | null
  if (res.status === 503) throw new RelayError('whatsapp_bot_offline')
  if (res.status === 429) throw new RelayError('rate_limited')
  if (res.status === 422 || data?.error === 'not_on_whatsapp') throw new RelayError('whatsapp_not_registered')
  throw new RelayError('whatsapp_send_failed')
}
