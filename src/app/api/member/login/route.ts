import { NextRequest, NextResponse } from 'next/server'
import { allowMemberAttempt, login, MEMBER_COOKIE, SESSION_SECONDS } from '@/lib/public-account'

export async function POST(req: NextRequest) {
  try {
    const b = await req.json()
    if (!b || typeof b !== 'object' || typeof b.identifier !== 'string' || typeof b.password !== 'string' || b.identifier.length > 320 || b.password.length > 128) {
      return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 })
    }

    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    if (!(await allowMemberAttempt('login-ip', ip, 15, 900)) || !(await allowMemberAttempt('login-id', b.identifier.trim().toLowerCase(), 8, 900))) {
      return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, { status: 429 })
    }

    // Temporary diagnostic: bypass Turnstile on password login while preserving rate limits.
    const result = await login(b.identifier, b.password)
    const res = NextResponse.json({ ok: true, user: result.user })
    res.cookies.set(MEMBER_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_SECONDS,
    })
    return res
  } catch (e) {
    const m = (e as Error).message
    return NextResponse.json(
      { error: m === 'email_unverified' ? 'Verifikasi email terlebih dahulu.' : 'Username/email atau password salah.' },
      { status: m === 'email_unverified' ? 403 : 401 },
    )
  }
}
