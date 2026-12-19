import { NextRequest, NextResponse } from 'next/server'
import { MEMBER_COOKIE, memberSessionForToken } from '@/lib/public-account'

// /profil memvalidasi sesi melalui /api/member/me di client. Membiarkannya
// melewati proxy mencegah redirect loop bila pemeriksaan DB sementara gagal.
const PUBLIC_PAGES = new Set(['/akun', '/profil'])

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl

  // API tidak dialihkan agar callback/webhook selalu dapat dijangkau; tiap handler
  // tetap harus menerapkan autentikasi atau validasi aksesnya sendiri.
  if (pathname === '/api' || pathname.startsWith('/api/') || PUBLIC_PAGES.has(pathname)) {
    return NextResponse.next()
  }

  const token = request.cookies.get(MEMBER_COOKIE)?.value
  if (token && await memberSessionForToken(token)) {
    return NextResponse.next()
  }

  const loginUrl = new URL('/akun', request.url)
  loginUrl.searchParams.set('next', `${pathname}${search}`)
  const response = NextResponse.redirect(loginUrl)
  if (token) response.cookies.set(MEMBER_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0 })
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logo.svg|.*\\..*).*)'],
}
