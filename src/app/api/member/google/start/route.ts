import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes } from 'node:crypto'

export async function GET(req: NextRequest) {
  const id = process.env.GOOGLE_CLIENT_ID
  const redirect = process.env.GOOGLE_REDIRECT_URI
  if (!id || !redirect) {
    return NextResponse.json({ error: 'Google login belum dikonfigurasi.' }, { status: 503 })
  }

  const state = randomBytes(24).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: id,
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()

  const production = process.env.NODE_ENV === 'production'
  const response = NextResponse.redirect(url)
  const cookieOptions = {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' as const : 'lax' as const,
    path: '/',
    maxAge: 600,
  }
  response.cookies.set('ff_google_state', state, cookieOptions)
  response.cookies.set('ff_google_verifier', verifier, cookieOptions)
  response.cookies.set('ff_google_remember', req.nextUrl.searchParams.get('remember') === '1' ? '1' : '0', cookieOptions)
  return response
}
