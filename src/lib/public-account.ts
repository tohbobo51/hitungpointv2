import { Pool } from 'pg'
import { randomBytes, createHash, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cookies } from 'next/headers'

const scrypt = promisify(scryptCb)
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
export const MEMBER_COOKIE = 'ff_member_session'
const SESSION_SECONDS = 60 * 60
const hash = (v: string) => createHash('sha256').update(v).digest('hex')
export const cleanUsername = (v: string) => v.trim().toLowerCase()
let schemaReady: Promise<void> | undefined
export async function ensurePublicAccountSchema() {
  schemaReady ??= (async () => {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS public_member;
      CREATE TABLE IF NOT EXISTS public_member.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), username varchar(24) NOT NULL UNIQUE,
        email varchar(320) NOT NULL UNIQUE, password_hash text, google_sub text UNIQUE,
        email_verified boolean NOT NULL DEFAULT false, role text NOT NULL DEFAULT 'USER' CHECK (role='USER'),
        created_at timestamptz NOT NULL DEFAULT now(), CHECK (username=lower(username))
      );
      CREATE TABLE IF NOT EXISTS public_member.verification_codes (
        id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES public_member.users(id) ON DELETE CASCADE,
        email varchar(320) NOT NULL, code_hash char(64) NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
        created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, consumed_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS verification_email_created ON public_member.verification_codes(email,created_at DESC);
      CREATE TABLE IF NOT EXISTS public_member.sessions (
        id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES public_member.users(id) ON DELETE CASCADE,
        token_hash char(64) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL, revoked_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS member_sessions_token ON public_member.sessions(token_hash,expires_at) WHERE revoked_at IS NULL;
      CREATE TABLE IF NOT EXISTS public_member.rate_limits (
        bucket text NOT NULL, subject_hash char(64) NOT NULL, window_started_at timestamptz NOT NULL,
        hits integer NOT NULL, PRIMARY KEY(bucket, subject_hash)
      );`)
  })().catch((error) => { schemaReady = undefined; throw error })
  return schemaReady
}

export async function allowMemberAttempt(bucket: string, subject: string, maxHits: number, windowSeconds: number) {
  await ensurePublicAccountSchema()
  const result = await pool.query(`INSERT INTO public_member.rate_limits(bucket,subject_hash,window_started_at,hits)
    VALUES($1,$2,now(),1) ON CONFLICT(bucket,subject_hash) DO UPDATE SET
    window_started_at=CASE WHEN public_member.rate_limits.window_started_at <= now()-($4::text||' seconds')::interval THEN now() ELSE public_member.rate_limits.window_started_at END,
    hits=CASE WHEN public_member.rate_limits.window_started_at <= now()-($3::text||' seconds')::interval THEN 1 ELSE public_member.rate_limits.hits+1 END
    RETURNING hits`, [bucket, hash(subject), windowSeconds])
  return Number(result.rows[0]?.hits ?? maxHits + 1) <= maxHits
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const key = (await scrypt(password, salt, 64)) as Buffer
  return `${salt}:${key.toString('hex')}`
}
async function checkPassword(password: string, stored: string) {
  const [salt, expected] = stored.split(':')
  const actual = (await scrypt(password, salt, 64)) as Buffer
  const expectedBuf = Buffer.from(expected, 'hex')
  return actual.length === expectedBuf.length && timingSafeEqual(actual, expectedBuf)
}
export async function captchaOkay(token: string | undefined, ip: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return process.env.NODE_ENV !== 'production'
  if (!token) return false
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(5000),
    })
    return response.ok && Boolean((await response.json()).success)
  } catch { return false }
}
async function sendVerification(email: string, code: string) {
  const key = process.env.RESEND_API_KEY
  const from = process.env.AUTH_EMAIL_FROM
  if (!key || !from) throw new Error('email_not_configured')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [email], subject: 'Kode verifikasi akun Booyah Royale', text: `Kode verifikasi Anda: ${code}. Berlaku 10 menit dan hanya dapat digunakan sekali.` }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('email_send_failed')
}
export async function signup(input: { username: string; email: string; password: string }) {
  await ensurePublicAccountSchema()
  const username = cleanUsername(input.username)
  const email = input.email.trim().toLowerCase()
  if (!/^[a-z0-9_]{3,24}$/.test(username) || !/^\S+@\S+\.\S+$/.test(email) || input.password.length < 10 || input.password.length > 128) throw new Error('invalid_input')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const existing = await client.query('SELECT id FROM public_member.users WHERE username=$1 OR email=$2 LIMIT 1', [username, email])
    if (existing.rowCount) throw new Error('account_exists')
    const recent = await client.query("SELECT count(*)::int n FROM public_member.verification_codes WHERE email=$1 AND created_at > now()-interval '1 hour'", [email])
    if (recent.rows[0].n >= 5) throw new Error('rate_limited')
    const passwordHash = await hashPassword(input.password)
    const user = await client.query("INSERT INTO public_member.users(username,email,password_hash,role,email_verified) VALUES($1,$2,$3,'USER',false) RETURNING id", [username,email,passwordHash])
    const code = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6,'0')
    await client.query("INSERT INTO public_member.verification_codes(user_id,email,code_hash,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')", [user.rows[0].id,email,hash(code)])
    await sendVerification(email, code)
    await client.query('COMMIT')
    return { ok: true }
  } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error } finally { client.release() }
}
export async function verifyEmail(emailInput: string, code: string) {
  await ensurePublicAccountSchema()
  const email = emailInput.trim().toLowerCase()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const row = await client.query("SELECT id,user_id,code_hash,attempts FROM public_member.verification_codes WHERE email=$1 AND consumed_at IS NULL AND expires_at>now() AND attempts<5 ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [email])
    if (!row.rowCount) throw new Error('invalid_code')
    if (!timingSafeEqual(Buffer.from(row.rows[0].code_hash), Buffer.from(hash(code)))) { await client.query('UPDATE public_member.verification_codes SET attempts=attempts+1 WHERE id=$1',[row.rows[0].id]); await client.query('COMMIT'); throw new Error('invalid_code') }
    await client.query('UPDATE public_member.verification_codes SET consumed_at=now() WHERE id=$1', [row.rows[0].id])
    await client.query('UPDATE public_member.users SET email_verified=true WHERE id=$1', [row.rows[0].user_id])
    await client.query('COMMIT')
    return true
  } catch (e) { await client.query('ROLLBACK').catch(()=>{}); throw e } finally { client.release() }
}
export async function login(identifier: string, password: string) {
  await ensurePublicAccountSchema()
  const key = identifier.trim().toLowerCase()
  const result = await pool.query('SELECT id,username,email,password_hash,email_verified FROM public_member.users WHERE (username=$1 OR email=$1) AND password_hash IS NOT NULL LIMIT 1', [key])
  if (!result.rowCount || !(await checkPassword(password, result.rows[0].password_hash))) throw new Error('invalid_credentials')
  const user = result.rows[0]
  if (!user.email_verified) throw new Error('email_unverified')
  const token = randomBytes(32).toString('base64url')
  await pool.query("INSERT INTO public_member.sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')", [user.id,hash(token)])
  return { token, user: { id: user.id, username: user.username, email: user.email } }
}
export async function memberSession() {
  await ensurePublicAccountSchema()
  const store = await cookies()
  const token = store.get(MEMBER_COOKIE)?.value
  if (!token) return null
  return memberSessionForToken(token)
}
export async function memberSessionForToken(token: string) {
  if (!token) return null
  await ensurePublicAccountSchema()
  const res = await pool.query('SELECT u.id,u.username,u.email,u.role,s.expires_at AS "expiresAt" FROM public_member.sessions s JOIN public_member.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND s.created_at>now()-interval \'1 hour\' AND s.revoked_at IS NULL LIMIT 1', [hash(token)])
  return res.rows[0] ?? null
}
export async function updateMemberUsername(userId: string, input: string) {
  await ensurePublicAccountSchema()
  const username = cleanUsername(input)
  if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new Error('invalid_username')
  try {
    const result = await pool.query(
      'UPDATE public_member.users SET username=$1 WHERE id=$2 RETURNING id,username,email,role',
      [username, userId],
    )
    if (!result.rowCount) throw new Error('account_not_found')
    return result.rows[0]
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new Error('username_taken')
    throw error
  }
}
export async function revokeMember(token: string | undefined) {
  await ensurePublicAccountSchema()
  if (token) await pool.query('UPDATE public_member.sessions SET revoked_at=now() WHERE token_hash=$1', [hash(token)])
}
export { SESSION_SECONDS }
