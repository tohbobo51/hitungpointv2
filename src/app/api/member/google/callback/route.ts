import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Pool } from 'pg'
import { ensurePublicAccountSchema, MEMBER_COOKIE, REMEMBERED_SESSION_SECONDS, SESSION_SECONDS } from '@/lib/public-account'

export const dynamic = 'force-dynamic'
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })

function callbackFailureCategory(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message === 'invalid_oauth_state') return 'google_state'
  if (message === 'google_missing_code') return 'google_missing_code'
  if (message === 'google_missing_state') return 'google_missing_state'
  if (message === 'google_state_cookie_missing') return 'google_state_cookie'
  if (message === 'google_verifier_cookie_missing') return 'google_verifier_cookie'
  if (message === 'google_state_mismatch') return 'google_state_mismatch'
  if (message === 'google_not_configured') return 'google_config'
  if (message === 'google_token_failed' || message === 'google_token_missing') return 'google_exchange'
  if (message === 'google_profile_invalid') return 'google_profile'
  if (message === 'google_identity_conflict' || message === 'google_account_create_failed') return 'google_account'
  if (message === 'google_banned') return 'google_banned'
  if (message === 'google_cancelled') return 'google_cancelled'
  if (message === 'google_provider_error') return 'google_provider'
  return 'google_server'
}

function safeDatabaseCode(error: unknown) {
  const code = (error as { code?: unknown })?.code
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined
}

export async function GET(req: NextRequest) {
  const target = new URL('/akun', req.url)
  const clearOAuthCookies = (response: NextResponse) => {
    for (const name of ['ff_google_state', 'ff_google_verifier', 'ff_google_remember']) {
      response.cookies.set(name, '', {
        httpOnly: true,
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 0,
      })
    }
    return response
  }

  try {
    const providerError = req.nextUrl.searchParams.get('error')
    if (providerError) {
      throw new Error(providerError === 'access_denied' ? 'google_cancelled' : 'google_provider_error')
    }

    const code = req.nextUrl.searchParams.get('code')
    const state = req.nextUrl.searchParams.get('state')
    const storedState = req.cookies.get('ff_google_state')?.value ?? ''
    const verifier = req.cookies.get('ff_google_verifier')?.value ?? ''
    if (!code) throw new Error('google_missing_code')
    if (!state) throw new Error('google_missing_state')
    if (!storedState) throw new Error('google_state_cookie_missing')
    if (!verifier) throw new Error('google_verifier_cookie_missing')

    const expected = Buffer.from(storedState)
    const actual = Buffer.from(state)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new Error('google_state_mismatch')
    }

    const clientId = process.env.GOOGLE_CLIENT_ID
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET
    const redirectUri = process.env.GOOGLE_REDIRECT_URI
    if (!clientId || !clientSecret || !redirectUri) throw new Error('google_not_configured')

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!tokenResponse.ok) throw new Error('google_token_failed')

    const tokenPayload = await tokenResponse.json() as { access_token?: string }
    if (!tokenPayload.access_token) throw new Error('google_token_missing')

    const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}` },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    const profile = await profileResponse.json() as { email?: string; email_verified?: boolean; sub?: string }
    if (!profileResponse.ok || profile.email_verified !== true || !profile.email || !profile.sub) {
      throw new Error('google_profile_invalid')
    }

    const email = profile.email.trim().toLowerCase()
    const googleSub = profile.sub
    await ensurePublicAccountSchema()

    const db = await pool.connect()
    let userId: string
    try {
      await db.query('BEGIN')
      const byGoogle = await db.query('SELECT id,email,banned_at FROM public_member.users WHERE google_sub=$1 FOR UPDATE', [googleSub])
      if (byGoogle.rowCount) {
        if (byGoogle.rows[0].email !== email) throw new Error('google_identity_conflict')
        if (byGoogle.rows[0].banned_at) throw new Error('google_banned')
        userId = byGoogle.rows[0].id
      } else {
        const byEmail = await db.query('SELECT id,google_sub,banned_at FROM public_member.users WHERE email=$1 FOR UPDATE', [email])
        if (byEmail.rowCount) {
          if (byEmail.rows[0].google_sub && byEmail.rows[0].google_sub !== googleSub) {
            throw new Error('google_identity_conflict')
          }
          if (byEmail.rows[0].banned_at) throw new Error('google_banned')
          userId = byEmail.rows[0].id
          await db.query('UPDATE public_member.users SET google_sub=$1,email_verified=true WHERE id=$2', [googleSub, userId])
        } else {
          const base = (email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 18) || 'member')
          let created
          for (let attempt = 0; attempt < 3; attempt++) {
            const username = `${base}_${randomBytes(3).toString('hex')}`
            try {
              created = await db.query(
                "INSERT INTO public_member.users(username,email,google_sub,email_verified,role) VALUES($1,$2,$3,true,'USER') RETURNING id",
                [username, email, googleSub],
              )
              break
            } catch (error) {
              if ((error as { code?: string }).code !== '23505' || attempt === 2) throw error
            }
          }
          if (!created?.rowCount) throw new Error('google_account_create_failed')
          userId = created.rows[0].id
        }
      }

      const sessionToken = randomBytes(32).toString('base64url')
      const rememberMe = req.cookies.get('ff_google_remember')?.value === '1'
      const expiresInSeconds = rememberMe ? REMEMBERED_SESSION_SECONDS : SESSION_SECONDS
      await db.query(
        "INSERT INTO public_member.sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+($3::text||' seconds')::interval)",
        [userId, createHash('sha256').update(sessionToken).digest('hex'), expiresInSeconds],
      )
      await db.query('COMMIT')

      const response = NextResponse.redirect(new URL('/', req.url))
      response.cookies.set(MEMBER_COOKIE, sessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: expiresInSeconds,
      })
      return clearOAuthCookies(response)
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      db.release()
    }
  } catch (error) {
    const category = callbackFailureCategory(error)
    const databaseCode = safeDatabaseCode(error)
    console.error('google_oauth_callback_failed', { category, databaseCode })
    target.searchParams.set('error', category)
    return clearOAuthCookies(NextResponse.redirect(target))
  }
}
