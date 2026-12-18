import { NextRequest, NextResponse } from 'next/server'
import { memberSession, updateMemberUsername } from '@/lib/public-account'

export async function GET() {
  const user = await memberSession()
  return NextResponse.json({ user }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Sesi berakhir. Silakan masuk kembali.' }, { status: 401 })

  try {
    const body = await req.json()
    if (!body || typeof body.username !== 'string') {
      return NextResponse.json({ error: 'Username tidak valid.' }, { status: 400 })
    }
    const updated = await updateMemberUsername(user.id, body.username)
    return NextResponse.json({ user: updated })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'username_taken') {
      return NextResponse.json({ error: 'Username sudah digunakan.' }, { status: 409 })
    }
    if (message === 'invalid_username') {
      return NextResponse.json({ error: 'Username harus 3–24 karakter, huruf kecil, angka, atau garis bawah.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Profil tidak dapat diperbarui.' }, { status: 500 })
  }
}
