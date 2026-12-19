import { NextRequest, NextResponse } from 'next/server'
import { memberSession, updateMemberProfile, usernameNextChange } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

function withCooldown<T extends { usernameChangedAt?: string | Date | null }>(user: T | null) {
  if (!user) return null
  return { ...user, usernameNextChangeAt: usernameNextChange(user.usernameChangedAt)?.toISOString() ?? null }
}

export async function GET() {
  const user = await memberSession()
  return NextResponse.json({ user: withCooldown(user) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Sesi berakhir. Silakan masuk kembali.' }, { status: 401 })

  try {
    const body = await req.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 })
    }
    await updateMemberProfile(user.id, body)
    const fresh = await memberSession()
    return NextResponse.json({ user: withCooldown(fresh) })
  } catch (error) {
    const message = (error as Error).message
    const map: Record<string, [string, number]> = {
      username_taken: ['Username sudah digunakan.', 409],
      invalid_username: ['Username harus 3–24 karakter: huruf kecil, angka, atau garis bawah.', 400],
      invalid_whatsapp: ['Nomor WhatsApp tidak valid (8–24 karakter angka).', 400],
      whatsapp_verified_locked: ['Nomor WhatsApp terverifikasi tidak dapat diganti.', 409],
      invalid_team: ['Nama tim minimal 3 karakter.', 400],
      invalid_representative: ['Nick perwakilan minimal 2 karakter.', 400],
    }
    if (message === 'username_cooldown') {
      const next = (error as { nextChangeAt?: Date }).nextChangeAt
      const label = next ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(next) : 'bulan depan'
      return NextResponse.json({ error: `Username hanya bisa diganti 1x per bulan. Bisa diganti lagi mulai ${label}.` }, { status: 429 })
    }
    if (map[message]) return NextResponse.json({ error: map[message][0] }, { status: map[message][1] })
    return NextResponse.json({ error: 'Profil tidak dapat diperbarui.' }, { status: 500 })
  }
}
