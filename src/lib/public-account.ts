import { Pool } from 'pg'
import { randomBytes, randomInt, createHash, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cookies } from 'next/headers'
import { botRelayConfigured, botRelayStatus, RelayError, sendOtpViaBot } from '@/lib/bot-relay'

const scrypt = promisify(scryptCb)
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
export const MEMBER_COOKIE = 'ff_member_session'
export const SESSION_SECONDS = 12 * 60 * 60
export const REMEMBERED_SESSION_SECONDS = 30 * 24 * 60 * 60
const hash = (v: string) => createHash('sha256').update(v).digest('hex')
export const cleanUsername = (v: string) => v.trim().toLowerCase()
export const OWNER_EMAIL = 'tohbobo51@gmail.com'
export const MEMBER_ROLES = ['OWNER', 'ADMIN', 'SCORING', 'USER'] as const
export type MemberRole = (typeof MEMBER_ROLES)[number]
const USERNAME_COOLDOWN_DAYS = 30
export const MIN_PASSWORD_LENGTH = 6
const DEFAULT_EMAIL_FROM = 'WarungFT <noreply@mail.warungft.my.id>'
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60
export const VERIFICATION_MAX_PER_HOUR = 3
const emailFrom = () => process.env.AUTH_EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM
let schemaReady: Promise<void> | undefined
export async function ensurePublicAccountSchema() {
  schemaReady ??= (async () => {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS public_member;
      CREATE TABLE IF NOT EXISTS public_member.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), username varchar(24) NOT NULL UNIQUE,
        email varchar(320) NOT NULL UNIQUE, password_hash text, google_sub text UNIQUE,
        email_verified boolean NOT NULL DEFAULT false, role text NOT NULL DEFAULT 'USER',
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
      );
      ALTER TABLE public_member.users
        ADD COLUMN IF NOT EXISTS display_name varchar(40),
        ADD COLUMN IF NOT EXISTS team_name varchar(30),
        ADD COLUMN IF NOT EXISTS representative varchar(20),
        ADD COLUMN IF NOT EXISTS whatsapp varchar(24),
        ADD COLUMN IF NOT EXISTS whatsapp_verified_at timestamptz,
        ADD COLUMN IF NOT EXISTS bio varchar(200),
        ADD COLUMN IF NOT EXISTS username_changed_at timestamptz,
        ADD COLUMN IF NOT EXISTS banned_at timestamptz,
        ADD COLUMN IF NOT EXISTS ban_reason varchar(200),
        ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_role_check' AND conrelid='public_member.users'::regclass) THEN
          ALTER TABLE public_member.users DROP CONSTRAINT users_role_check;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_role_valid' AND conrelid='public_member.users'::regclass) THEN
          ALTER TABLE public_member.users ADD CONSTRAINT users_role_valid CHECK (role IN ('OWNER','ADMIN','SCORING','USER'));
        END IF;
      END $$;
      CREATE TABLE IF NOT EXISTS public_member.auth_challenges (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public_member.users(id) ON DELETE CASCADE,
        kind text NOT NULL, subject text NOT NULL, secret_hash char(64) NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
        created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, consumed_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS member_auth_challenge_lookup ON public_member.auth_challenges(kind,subject,created_at DESC);
      CREATE INDEX IF NOT EXISTS member_auth_challenge_user ON public_member.auth_challenges(user_id,kind,created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS member_verified_whatsapp_unique ON public_member.users(whatsapp)
        WHERE whatsapp_verified_at IS NOT NULL AND whatsapp IS NOT NULL;`)
    await pool.query("UPDATE public_member.users SET role='OWNER' WHERE email=$1 AND role<>'OWNER'", [OWNER_EMAIL])
  })().catch((error) => { schemaReady = undefined; throw error })
  return schemaReady
}

export async function allowMemberAttempt(bucket: string, subject: string, maxHits: number, windowSeconds: number) {
  await ensurePublicAccountSchema()
  const result = await pool.query(`INSERT INTO public_member.rate_limits(bucket,subject_hash,window_started_at,hits)
    VALUES($1,$2,now(),1) ON CONFLICT(bucket,subject_hash) DO UPDATE SET
    window_started_at=CASE WHEN public_member.rate_limits.window_started_at <= now()-($3::text||' seconds')::interval THEN now() ELSE public_member.rate_limits.window_started_at END,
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
function verificationEmail(code: string) {
  // Kode ada di subjek dan di isi email dengan huruf besar: Gmail/Outlook mengenalinya sebagai kode sekali pakai
  const subject = `Kode verifikasi WarungFT: ${code}`
  const text = [
    `Kode verifikasi WarungFT kamu: ${code}`,
    '',
    'Kode berlaku 10 menit dan hanya bisa dipakai sekali.',
    'Jangan bagikan kode ini ke siapa pun, termasuk yang mengaku admin WarungFT.',
    'Kalau bukan kamu yang mendaftar, abaikan saja email ini.',
  ].join('\n')
  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Kode verifikasi kamu: ${code}. Berlaku 10 menit.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;border:1px solid #e4e4e7;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="padding:28px 28px 4px;font-size:20px;font-weight:800;letter-spacing:2px;color:#b8860b;">WARUNGFT</td></tr>
<tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.6;color:#27272a;">Gunakan kode di bawah untuk memverifikasi email akun WarungFT kamu.</td></tr>
<tr><td style="padding:20px 28px;"><div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:18px 8px;text-align:center;font-family:'Courier New',Courier,monospace;font-size:38px;font-weight:800;letter-spacing:12px;color:#18181b;">${code}</div></td></tr>
<tr><td style="padding:0 28px 8px;font-size:13px;line-height:1.6;color:#52525b;">Kode berlaku <b>10 menit</b> dan hanya bisa dipakai sekali. Tekan dan tahan kode untuk menyalinnya.</td></tr>
<tr><td style="padding:8px 28px 28px;font-size:12px;line-height:1.6;color:#71717a;">Jangan bagikan kode ini ke siapa pun. Kalau bukan kamu yang mendaftar, abaikan email ini.</td></tr>
</table></td></tr></table></body></html>`
  return { subject, text, html }
}
async function sendVerification(email: string, code: string) {
  const key = process.env.RESEND_API_KEY
  const from = emailFrom()
  if (!key) throw new Error('email_not_configured')
  const { subject, text, html } = verificationEmail(code)
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [email], subject, text, html }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('email_send_failed')
}
/** Kirim ulang kode: jeda 1 menit antar kiriman dan maksimal 3 kiriman per jam per email (kiriman pertama saat daftar ikut dihitung) */
export async function resendVerification(emailInput: string): Promise<{ retryAfter: number }> {
  await ensurePublicAccountSchema()
  const email = emailInput.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 320) throw new Error('invalid_input')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const user = await client.query('SELECT id FROM public_member.users WHERE email=$1 AND email_verified=false AND password_hash IS NOT NULL LIMIT 1 FOR UPDATE', [email])
    // Jawaban sama untuk email yang tidak ada / sudah terverifikasi supaya tidak bisa dipakai menebak akun
    if (!user.rowCount) { await client.query('ROLLBACK'); return { retryAfter: VERIFICATION_RESEND_COOLDOWN_SECONDS } }
    const stats = await client.query("SELECT count(*)::int n, EXTRACT(EPOCH FROM (now()-max(created_at)))::float since_last, EXTRACT(EPOCH FROM (now()-min(created_at)))::float since_first FROM public_member.verification_codes WHERE email=$1 AND created_at > now()-interval '1 hour'", [email])
    const { n, since_last: sinceLast, since_first: sinceFirst } = stats.rows[0]
    if (n > 0 && sinceLast < VERIFICATION_RESEND_COOLDOWN_SECONDS) {
      throw Object.assign(new Error('cooldown'), { retryAfter: Math.ceil(VERIFICATION_RESEND_COOLDOWN_SECONDS - sinceLast) })
    }
    if (n >= VERIFICATION_MAX_PER_HOUR) {
      throw Object.assign(new Error('rate_limited'), { retryAfter: Math.max(60, Math.ceil(3600 - sinceFirst)) })
    }
    const code = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6,'0')
    await client.query("UPDATE public_member.verification_codes SET consumed_at=now() WHERE email=$1 AND consumed_at IS NULL", [email])
    await client.query("INSERT INTO public_member.verification_codes(user_id,email,code_hash,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')", [user.rows[0].id,email,hash(code)])
    await sendVerification(email, code)
    await client.query('COMMIT')
    return { retryAfter: VERIFICATION_RESEND_COOLDOWN_SECONDS }
  } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error } finally { client.release() }
}
export async function signup(input: { username: string; email: string; password: string }) {
  await ensurePublicAccountSchema()
  const username = cleanUsername(input.username)
  const email = input.email.trim().toLowerCase()
  if (!/^[a-z0-9_]{3,24}$/.test(username) || !/^\S+@\S+\.\S+$/.test(email) || input.password.length < MIN_PASSWORD_LENGTH || input.password.length > 128) throw new Error('invalid_input')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const existing = await client.query('SELECT id FROM public_member.users WHERE username=$1 OR email=$2 LIMIT 1', [username, email])
    if (existing.rowCount) throw new Error('account_exists')
    const recent = await client.query("SELECT count(*)::int n FROM public_member.verification_codes WHERE email=$1 AND created_at > now()-interval '1 hour'", [email])
    if (recent.rows[0].n >= VERIFICATION_MAX_PER_HOUR) throw new Error('rate_limited')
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
export async function login(identifier: string, password: string, rememberMe = false) {
  await ensurePublicAccountSchema()
  const key = identifier.trim().toLowerCase()
  const result = await pool.query('SELECT id,username,email,password_hash,email_verified,banned_at FROM public_member.users WHERE (username=$1 OR email=$1) AND password_hash IS NOT NULL LIMIT 1', [key])
  if (!result.rowCount || !(await checkPassword(password, result.rows[0].password_hash))) throw new Error('invalid_credentials')
  const user = result.rows[0]
  if (!user.email_verified) throw new Error('email_unverified')
  if (user.banned_at) throw new Error('account_banned')
  const token = randomBytes(32).toString('base64url')
  const expiresInSeconds = rememberMe ? REMEMBERED_SESSION_SECONDS : SESSION_SECONDS
  await pool.query("INSERT INTO public_member.sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+($3::text||' seconds')::interval)", [user.id,hash(token),expiresInSeconds])
  return { token, expiresInSeconds, user: { id: user.id, username: user.username, email: user.email } }
}
export async function memberSession() {
  await ensurePublicAccountSchema()
  const store = await cookies()
  const token = store.get(MEMBER_COOKIE)?.value
  if (!token) return null
  return memberSessionForToken(token)
}
const SESSION_COLUMNS = `u.id,u.username,u.email,
  CASE WHEN u.email=$2 AND u.email_verified THEN 'OWNER' ELSE u.role END AS role,
  u.display_name AS "displayName",u.team_name AS "teamName",u.representative,u.whatsapp,
  u.whatsapp_verified_at AS "whatsappVerifiedAt",u.bio,
  u.username_changed_at AS "usernameChangedAt",u.created_at AS "createdAt",s.expires_at AS "expiresAt"`

export async function memberSessionForToken(token: string) {
  if (!token) return null
  await ensurePublicAccountSchema()
  const res = await pool.query(`SELECT ${SESSION_COLUMNS} FROM public_member.sessions s JOIN public_member.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND u.banned_at IS NULL LIMIT 1`, [hash(token), OWNER_EMAIL])
  return res.rows[0] ?? null
}

/** Nomor Indonesia → digit berawalan 62 tanpa 0 ekstra. "+62 0862-7262-2811", "0862 7262 2811", "862-7262-2811" semuanya jadi 628627262811. */
export function toIndonesianDigits(value: string) {
  let digits = value.replace(/\D/g, '')
  if (value.trim().startsWith('00')) digits = digits.replace(/^00/, '')
  if (digits.startsWith('62')) digits = `62${digits.slice(2).replace(/^0+/, '')}`
  else if (digits.startsWith('0')) digits = `62${digits.replace(/^0+/, '')}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return digits
}

export function normalizeMemberWhatsapp(value: string) {
  const digits = toIndonesianDigits(value)
  return /^62[0-9]{8,13}$/.test(digits) ? digits : null
}

export const WA_OTP_MAX_PER_HOUR = 3
export const WA_OTP_COOLDOWN_SECONDS = 60

export async function requestWhatsappVerification(userId: string, inputPhone: string) {
  await ensurePublicAccountSchema()
  const phone = normalizeMemberWhatsapp(inputPhone)
  if (!phone) throw new Error('invalid_whatsapp')
  // Pastikan relay terkonfigurasi dan bot WhatsApp online SEBELUM kode dibuat / kuota dipakai.
  if (!botRelayConfigured()) throw new Error('whatsapp_not_configured')
  const relay = await botRelayStatus()
  if (relay === 'offline') throw new Error('whatsapp_bot_offline')
  if (relay === 'unreachable') throw new Error('whatsapp_relay_unreachable')
  if (relay === 'unauthorized') throw new Error('whatsapp_relay_unauthorized')
  // Jeda 1 menit dicek lebih dulu supaya percobaan yang ditolak jeda tidak menghabiskan jatah per jam.
  if (!(await allowMemberAttempt('wa-otp-resend', userId, 1, 60))) throw new Error('resend_cooldown')
  // Maksimal 3 kali kirim per jam (termasuk kirim ulang) per akun dan per nomor.
  if (!(await allowMemberAttempt('wa-otp-account', userId, WA_OTP_MAX_PER_HOUR, 3600)) ||
      !(await allowMemberAttempt('wa-otp-phone', phone, WA_OTP_MAX_PER_HOUR, 3600))) throw new Error('rate_limited')
  const already = await pool.query('SELECT id FROM public_member.users WHERE id=$1 AND whatsapp_verified_at IS NOT NULL LIMIT 1', [userId])
  if (already.rowCount) throw new Error('whatsapp_verified_locked')
  const duplicate = await pool.query('SELECT id FROM public_member.users WHERE whatsapp=$1 AND whatsapp_verified_at IS NOT NULL AND id<>$2 LIMIT 1', [phone,userId])
  if (duplicate.rowCount) throw new Error('whatsapp_in_use')
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await pool.query("UPDATE public_member.auth_challenges SET consumed_at=now() WHERE user_id=$1 AND kind='WHATSAPP_OTP' AND consumed_at IS NULL", [userId])
  const challenge = await pool.query("INSERT INTO public_member.auth_challenges(user_id,kind,subject,secret_hash,expires_at) VALUES($1,'WHATSAPP_OTP',$2,$3,now()+interval '10 minutes') RETURNING id", [userId,phone,hash(code)])
  try { await sendOtpViaBot(phone, code, 10) }
  catch (error) {
    await pool.query('UPDATE public_member.auth_challenges SET consumed_at=now() WHERE id=$1', [challenge.rows[0].id])
    throw error instanceof RelayError ? new Error(error.code) : error
  }
  const sent = await pool.query("SELECT count(*)::int AS n FROM public_member.auth_challenges WHERE user_id=$1 AND kind='WHATSAPP_OTP' AND created_at > now()-interval '1 hour'", [userId])
  const remaining = Math.max(0, WA_OTP_MAX_PER_HOUR - Number(sent.rows[0]?.n ?? 0))
  return { challengeId: challenge.rows[0].id, remaining, cooldownSeconds: WA_OTP_COOLDOWN_SECONDS }
}

export async function verifyMemberWhatsapp(userId: string, challengeId: string, codeInput: string) {
  await ensurePublicAccountSchema()
  if (!/^[0-9]{6}$/.test(codeInput)) throw new Error('invalid_code')
  const client = await pool.connect()
  let result: 'ok' | 'invalid' | 'taken' | 'locked' = 'invalid'
  try {
    await client.query('BEGIN')
    const challenge = await client.query("SELECT id,subject,secret_hash FROM public_member.auth_challenges WHERE id=$1 AND user_id=$2 AND kind='WHATSAPP_OTP' AND consumed_at IS NULL AND expires_at>now() AND attempts<5 FOR UPDATE", [challengeId,userId])
    if (challenge.rowCount) {
      const row = challenge.rows[0]
      const expected = Buffer.from(row.secret_hash)
      const actual = Buffer.from(hash(codeInput))
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await client.query('UPDATE public_member.auth_challenges SET attempts=attempts+1 WHERE id=$1', [challengeId])
      } else {
        const phone = row.subject as string
        const duplicate = await client.query('SELECT id FROM public_member.users WHERE whatsapp=$1 AND whatsapp_verified_at IS NOT NULL AND id<>$2 LIMIT 1', [phone,userId])
        if (duplicate.rowCount) result = 'taken'
        else {
          const user = await client.query('UPDATE public_member.users SET whatsapp=$1,whatsapp_verified_at=now() WHERE id=$2 AND whatsapp_verified_at IS NULL RETURNING id', [phone,userId])
          if (!user.rowCount) result = 'locked'
          else {
            await client.query('UPDATE public_member.auth_challenges SET consumed_at=now() WHERE id=$1', [challengeId])
            await client.query(`UPDATE "SlotRegistration" SET "chatId"=$1,"userId"=$1
              WHERE provider='web' AND regexp_replace(coalesce("whatsappNumber",''),'[^0-9]','','g') IN ($2,$3,$4)`, [userId,phone,`0${phone.slice(2)}`,phone.slice(2)])
            result = 'ok'
          }
        }
      }
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if ((error as { code?: string }).code === '23505') throw new Error('whatsapp_in_use')
    throw error
  } finally { client.release() }
  if (result !== 'ok') throw new Error(result === 'taken' ? 'whatsapp_in_use' : result === 'locked' ? 'whatsapp_verified_locked' : 'invalid_code')
  return true
}

async function sendPasswordReset(email: string, token: string, challengeId: string) {
  const key = process.env.RESEND_API_KEY
  const from = emailFrom()
  if (!key) throw new Error('email_not_configured')
  const base = (process.env.PUBLIC_APP_URL || 'https://warungft.my.id').replace(/\/$/, '')
  const link = `${base}/akun?reset=${encodeURIComponent(challengeId)}&token=${encodeURIComponent(token)}`
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [email], subject: 'Reset password akun WarungFT', text: `Gunakan tautan berikut untuk mengatur password baru (berlaku 30 menit, sekali pakai): ${link}\nJika Anda tidak meminta reset password, abaikan email ini.` }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('email_send_failed')
}

export async function requestPasswordReset(emailInput: string) {
  await ensurePublicAccountSchema()
  const email = emailInput.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(email)) return
  const user = await pool.query('SELECT id,email FROM public_member.users WHERE email=$1 AND password_hash IS NOT NULL AND email_verified=true AND banned_at IS NULL LIMIT 1', [email])
  if (!user.rowCount) return
  const token = randomBytes(32).toString('base64url')
  await pool.query("UPDATE public_member.auth_challenges SET consumed_at=now() WHERE user_id=$1 AND kind='PASSWORD_RESET' AND consumed_at IS NULL", [user.rows[0].id])
  const challenge = await pool.query("INSERT INTO public_member.auth_challenges(user_id,kind,subject,secret_hash,expires_at) VALUES($1,'PASSWORD_RESET',$2,$3,now()+interval '30 minutes') RETURNING id", [user.rows[0].id,email,hash(token)])
  try { await sendPasswordReset(email, token, challenge.rows[0].id) }
  catch (error) {
    await pool.query('UPDATE public_member.auth_challenges SET consumed_at=now() WHERE id=$1', [challenge.rows[0].id])
    throw error
  }
}

export async function completePasswordReset(challengeId: string, token: string, password: string) {
  await ensurePublicAccountSchema()
  if (!/^[0-9a-f-]{36}$/i.test(challengeId) || token.length < 32 || token.length > 128 || password.length < MIN_PASSWORD_LENGTH || password.length > 128) throw new Error('invalid_reset')
  const newHash = await hashPassword(password)
  const client = await pool.connect()
  let valid = false
  try {
    await client.query('BEGIN')
    const row = await client.query("SELECT id,user_id,secret_hash FROM public_member.auth_challenges WHERE id=$1 AND kind='PASSWORD_RESET' AND consumed_at IS NULL AND expires_at>now() AND attempts<5 FOR UPDATE", [challengeId])
    if (row.rowCount) {
      const expected = Buffer.from(row.rows[0].secret_hash)
      const actual = Buffer.from(hash(token))
      if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
        await client.query('UPDATE public_member.users SET password_hash=$1 WHERE id=$2', [newHash,row.rows[0].user_id])
        await client.query('UPDATE public_member.sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [row.rows[0].user_id])
        await client.query('UPDATE public_member.auth_challenges SET consumed_at=now() WHERE id=$1', [challengeId])
        valid = true
      } else await client.query('UPDATE public_member.auth_challenges SET attempts=attempts+1 WHERE id=$1', [challengeId])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally { client.release() }
  if (!valid) throw new Error('invalid_reset')
}

/** Akun demo (untuk tim verifikasi payment gateway): pembayarannya tidak memasukkan nomor ke grup WhatsApp. */
export async function isDemoMember(userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false
  try {
    await ensurePublicAccountSchema()
    const res = await pool.query('SELECT 1 FROM public_member.users WHERE id=$1 AND is_demo=true LIMIT 1', [userId])
    return Boolean(res.rowCount)
  } catch { return false }
}

/** Semua ID akun demo (dipakai untuk menyaring nomor demo dari daftar peserta yang dikirim ke bot WhatsApp) */
export async function demoMemberIds(): Promise<Set<string>> {
  try {
    await ensurePublicAccountSchema()
    const res = await pool.query('SELECT id FROM public_member.users WHERE is_demo=true')
    return new Set(res.rows.map((row) => String(row.id)))
  } catch { return new Set() }
}

export const isStaffRole = (role: string | undefined) => role === 'OWNER' || role === 'ADMIN'
export function usernameNextChange(changedAt: string | Date | null | undefined) {
  if (!changedAt) return null
  const next = new Date(new Date(changedAt).getTime() + USERNAME_COOLDOWN_DAYS * 86_400_000)
  return next.getTime() > Date.now() ? next : null
}

export type ProfileInput = {
  username?: string; displayName?: string; teamName?: string
  representative?: string; whatsapp?: string; bio?: string
}
const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '')

/** Simpan profil; username hanya boleh diganti 1x per 30 hari. */
export async function updateMemberProfile(userId: string, input: ProfileInput) {
  await ensurePublicAccountSchema()
  const displayName = clip(input.displayName, 40)
  const teamName = clip(input.teamName, 30)
  const representative = clip(input.representative, 20)
  const whatsapp = clip(input.whatsapp, 24)
  const bio = typeof input.bio === 'string' ? input.bio.trim().slice(0, 200) : ''
  if (whatsapp && !/^[+0-9() .-]{8,24}$/.test(whatsapp)) throw new Error('invalid_whatsapp')
  if (teamName && teamName.length < 3) throw new Error('invalid_team')
  if (representative && representative.length < 2) throw new Error('invalid_representative')

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query('SELECT username,username_changed_at,whatsapp,whatsapp_verified_at FROM public_member.users WHERE id=$1 FOR UPDATE', [userId])
    if (!current.rowCount) throw new Error('account_not_found')
    let username: string = current.rows[0].username
    let changedAt: Date | string | null = current.rows[0].username_changed_at
    if (current.rows[0].whatsapp_verified_at && clip(input.whatsapp, 24) !== current.rows[0].whatsapp) throw new Error('whatsapp_verified_locked')
    if (typeof input.username === 'string') {
      const wanted = cleanUsername(input.username)
      if (!/^[a-z0-9_]{3,24}$/.test(wanted)) throw new Error('invalid_username')
      if (wanted !== username) {
        const next = usernameNextChange(changedAt)
        if (next) throw Object.assign(new Error('username_cooldown'), { nextChangeAt: next })
        username = wanted
        changedAt = new Date()
      }
    }
    await client.query(
      `UPDATE public_member.users SET username=$1,username_changed_at=$2,display_name=$3,team_name=$4,representative=$5,whatsapp=$6,bio=$7 WHERE id=$8`,
      [username, changedAt, displayName || null, teamName || null, representative || null, whatsapp || null, bio || null, userId],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if ((error as { code?: string }).code === '23505') throw new Error('username_taken')
    throw error
  } finally {
    client.release()
  }
}

// ---------------- Panel Owner ----------------
export async function listMembers(query: string, limit = 50) {
  await ensurePublicAccountSchema()
  const q = `%${query.trim().toLowerCase().replace(/[%_\\]/g, '')}%`
  const res = await pool.query(
    `SELECT id,username,email,role,email_verified AS "emailVerified",banned_at AS "bannedAt",ban_reason AS "banReason",
       display_name AS "displayName",team_name AS "teamName",whatsapp,created_at AS "createdAt"
     FROM public_member.users WHERE ($1='%%' OR username LIKE $1 OR email LIKE $1 OR lower(coalesce(display_name,'')) LIKE $1)
     ORDER BY (CASE role WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 WHEN 'SCORING' THEN 2 ELSE 3 END), created_at DESC LIMIT $2`,
    [q, Math.min(Math.max(limit, 1), 100)],
  )
  return res.rows.map((r) => (r.email === OWNER_EMAIL && r.emailVerified ? { ...r, role: 'OWNER' } : r))
}

export type OwnerAction =
  | { action: 'ban'; reason?: string }
  | { action: 'unban' }
  | { action: 'set_username'; username: string }
  | { action: 'set_role'; role: string }
  | { action: 'verify_whatsapp'; phone?: string }
  | { action: 'reset_wa_cooldown' }
  | { action: 'delete' }

export async function ownerUpdateMember(actorId: string, targetId: string, input: OwnerAction) {
  await ensurePublicAccountSchema()
  const target = await pool.query('SELECT id,email,role FROM public_member.users WHERE id=$1', [targetId])
  if (!target.rowCount) throw new Error('account_not_found')
  const row = target.rows[0]
  const targetIsOwner = row.role === 'OWNER' || row.email === OWNER_EMAIL
  if (targetIsOwner && input.action !== 'set_username' && input.action !== 'verify_whatsapp' && input.action !== 'reset_wa_cooldown') throw new Error('owner_protected')
  if (actorId === targetId && (input.action === 'ban' || input.action === 'set_role' || input.action === 'delete')) throw new Error('self_action')

  try {
    if (input.action === 'delete') {
      // Sesi, kode verifikasi, dan tantangan login ikut terhapus (ON DELETE CASCADE)
      await pool.query('DELETE FROM public_member.users WHERE id=$1', [targetId])
    } else if (input.action === 'ban') {
      await pool.query('UPDATE public_member.users SET banned_at=now(),ban_reason=$2 WHERE id=$1', [targetId, clip(input.reason, 200) || null])
      await pool.query('UPDATE public_member.sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [targetId])
    } else if (input.action === 'unban') {
      await pool.query('UPDATE public_member.users SET banned_at=NULL,ban_reason=NULL WHERE id=$1', [targetId])
    } else if (input.action === 'set_username') {
      const username = cleanUsername(input.username)
      if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new Error('invalid_username')
      await pool.query('UPDATE public_member.users SET username=$1 WHERE id=$2', [username, targetId])
    } else if (input.action === 'set_role') {
      if (input.role !== 'ADMIN' && input.role !== 'SCORING' && input.role !== 'USER') throw new Error('invalid_role')
      await pool.query('UPDATE public_member.users SET role=$1 WHERE id=$2', [input.role, targetId])
    } else if (input.action === 'verify_whatsapp') {
      const current = await pool.query('SELECT whatsapp FROM public_member.users WHERE id=$1', [targetId])
      const phone = normalizeMemberWhatsapp(input.phone?.trim() || current.rows[0]?.whatsapp || '')
      if (!phone) throw new Error('invalid_whatsapp')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const dup = await client.query('SELECT id FROM public_member.users WHERE whatsapp=$1 AND whatsapp_verified_at IS NOT NULL AND id<>$2 LIMIT 1', [phone, targetId])
        if (dup.rowCount) throw new Error('whatsapp_in_use')
        await client.query('UPDATE public_member.users SET whatsapp=$1,whatsapp_verified_at=now() WHERE id=$2', [phone, targetId])
        await client.query("UPDATE public_member.auth_challenges SET consumed_at=now() WHERE user_id=$1 AND kind='WHATSAPP_OTP' AND consumed_at IS NULL", [targetId])
        await client.query(`UPDATE "SlotRegistration" SET "chatId"=$1,"userId"=$1
          WHERE provider='web' AND regexp_replace(coalesce("whatsappNumber",''),'[^0-9]','','g') IN ($2,$3,$4)`, [targetId, phone, `0${phone.slice(2)}`, phone.slice(2)])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally { client.release() }
    } else if (input.action === 'reset_wa_cooldown') {
      // Hapus jeda 1 menit + jatah 3x/jam akun ini (dan nomor yang pernah dipakai), serta riwayat kirim 1 jam terakhir.
      const phones = await pool.query("SELECT DISTINCT subject FROM public_member.auth_challenges WHERE user_id=$1 AND kind='WHATSAPP_OTP'", [targetId])
      const wa = await pool.query('SELECT whatsapp FROM public_member.users WHERE id=$1', [targetId])
      const subjects = [...phones.rows.map((r: { subject: string }) => r.subject), normalizeMemberWhatsapp(wa.rows[0]?.whatsapp || '')].filter(Boolean) as string[]
      await pool.query("DELETE FROM public_member.rate_limits WHERE (bucket IN ('wa-otp-resend','wa-otp-account') AND subject_hash=$1) OR (bucket='wa-otp-phone' AND subject_hash = ANY($2::text[]))", [hash(targetId), subjects.map(hash)])
      await pool.query("DELETE FROM public_member.auth_challenges WHERE user_id=$1 AND kind='WHATSAPP_OTP' AND created_at > now()-interval '1 hour'", [targetId])
    }
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new Error(input.action === 'verify_whatsapp' ? 'whatsapp_in_use' : 'username_taken')
    throw error
  }
}
export async function revokeMember(token: string | undefined) {
  await ensurePublicAccountSchema()
  if (token) await pool.query('UPDATE public_member.sessions SET revoked_at=now() WHERE token_hash=$1', [hash(token)])
}
