import { NextRequest, NextResponse } from 'next/server'
import { allowMemberAttempt, completePasswordReset, requestPasswordReset } from '@/lib/public-account'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body.action !== 'string') return NextResponse.json({ error: 'Permintaan tidak valid.' }, { status: 400 })
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (body.action === 'forgot') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 320) : ''
    if (!(await allowMemberAttempt('password-reset-ip', ip, 10, 3600)) || !(await allowMemberAttempt('password-reset-email', email || ip, 3, 3600))) {
      return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, { status: 429 })
    }
    try { await requestPasswordReset(email) }
    catch (error) { console.error('password_reset_email_failed', { reason: (error as Error).message }) }
    return NextResponse.json({ ok: true, message: 'Jika email terdaftar dan dapat direset, tautan akan segera dikirim.' })
  }
  if (body.action === 'reset') {
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId : ''
    const token = typeof body.token === 'string' ? body.token : ''
    const password = typeof body.password === 'string' ? body.password : ''
    try {
      if (!(await allowMemberAttempt('password-reset-complete-ip', ip, 20, 3600))) return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, { status: 429 })
      await completePasswordReset(challengeId, token, password)
      return NextResponse.json({ ok: true, message: 'Password berhasil diubah. Silakan masuk kembali.' })
    } catch {
      return NextResponse.json({ error: 'Tautan reset tidak valid, kedaluwarsa, atau sudah digunakan. Minta tautan baru.' }, { status: 400 })
    }
  }
  return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 })
}
