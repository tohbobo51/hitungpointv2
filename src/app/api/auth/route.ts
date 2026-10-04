import { NextRequest, NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  checkCredentials,
  createToken,
  getAdminSession,
} from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/auth — cek status sesi
export async function GET() {
  const session = await getAdminSession()
  if (!session) {
    return NextResponse.json({ authenticated: false })
  }
  return NextResponse.json({ authenticated: true, email: session.email })
}

// POST /api/auth — login { email, password }
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const email = String(body?.email ?? '')
    const password = String(body?.password ?? '')

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email dan sandi wajib diisi.' },
        { status: 400 }
      )
    }

    if (!checkCredentials(email, password)) {
      // Delay kecil untuk memperlambat brute force
      await new Promise((r) => setTimeout(r, 600))
      return NextResponse.json(
        { error: 'Email atau sandi salah.' },
        { status: 401 }
      )
    }

    const res = NextResponse.json({
      authenticated: true,
      email: email.trim().toLowerCase(),
    })
    res.cookies.set(SESSION_COOKIE, createToken(email.trim().toLowerCase()), {
      httpOnly: true,
      sameSite: 'lax',
      secure: false, // preview environment berjalan di belakang proxy https→http
      path: '/',
      maxAge: SESSION_MAX_AGE,
    })
    return res
  } catch {
    return NextResponse.json({ error: 'Permintaan tidak valid.' }, { status: 400 })
  }
}

// DELETE /api/auth — logout
export async function DELETE() {
  const res = NextResponse.json({ authenticated: false })
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 })
  return res
}
