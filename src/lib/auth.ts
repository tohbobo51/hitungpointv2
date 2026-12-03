// ============================================================
// Autentikasi Admin — sesi cookie ber-tanda tangan HMAC-SHA256
// Kredensial tunggal, dibaca dari environment variable server.
// ============================================================

import { createHash, createHmac, timingSafeEqual } from 'crypto'
import { cookies } from 'next/headers'

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase()
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? ''
const SECRET = process.env.ADMIN_SESSION_SECRET ?? ''

// Tanpa ketiga variabel di atas, login admin ditolak
const isConfigured = Boolean(ADMIN_EMAIL && ADMIN_PASSWORD && SECRET)

export const SESSION_COOKIE = 'ff_admin_session'
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7 // 7 hari (detik)

function sha(input: string): Buffer {
  return createHash('sha256').update(input).digest()
}

/** Verifikasi kredensial (aman dari timing attack) */
export function checkCredentials(email: string, password: string): boolean {
  if (!isConfigured) return false
  const emailOk = timingSafeEqual(
    sha(email.trim().toLowerCase()),
    sha(ADMIN_EMAIL)
  )
  const passOk = timingSafeEqual(sha(password), sha(ADMIN_PASSWORD))
  return emailOk && passOk
}

function sign(payload: string): string {
  return createHmac('sha256', SECRET).update(payload).digest('hex')
}

/** Token format: base64url("email|exp").signature */
export function createToken(email: string): string {
  const exp = Date.now() + SESSION_MAX_AGE * 1000
  const payload = `${email}|${exp}`
  return `${Buffer.from(payload).toString('base64url')}.${sign(payload)}`
}

export function verifyToken(
  token: string | undefined | null
): { email: string } | null {
  if (!token || !isConfigured) return null
  const [b64, sig] = token.split('.')
  if (!b64 || !sig) return null
  try {
    const payload = Buffer.from(b64, 'base64url').toString('utf8')
    const a = Buffer.from(sig)
    const b = Buffer.from(sign(payload))
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const [email, expStr] = payload.split('|')
    if (!email || !expStr) return null
    if (Number(expStr) < Date.now()) return null
    return { email }
  } catch {
    return null
  }
}

/** Ambil sesi admin dari cookie request (untuk route handler) */
export async function getAdminSession(): Promise<{ email: string } | null> {
  const store = await cookies()
  return verifyToken(store.get(SESSION_COOKIE)?.value)
}
