import { NextRequest, NextResponse } from 'next/server'
import { allowMemberAttempt, resendVerification } from '@/lib/public-account'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const b = await req.json().catch(() => null)
    if (!b || typeof b.email !== 'string') return NextResponse.json({ error: 'Email tidak valid.' }, { status: 400 })
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    if (!(await allowMemberAttempt('resend-ip', ip, 12, 3600))) return NextResponse.json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, { status: 429 })
    const { retryAfter } = await resendVerification(b.email)
    return NextResponse.json({ ok: true, message: 'Jika email terdaftar dan belum terverifikasi, kode baru sudah dikirim.', retryAfter })
  } catch (e) {
    const err = e as Error & { retryAfter?: number }
    if (err.message === 'cooldown') return NextResponse.json({ error: `Tunggu ${err.retryAfter} detik sebelum kirim ulang.`, retryAfter: err.retryAfter }, { status: 429 })
    if (err.message === 'rate_limited') return NextResponse.json({ error: 'Batas kirim ulang tercapai (3 kali per jam). Coba lagi nanti.', retryAfter: err.retryAfter }, { status: 429 })
    if (err.message === 'invalid_input') return NextResponse.json({ error: 'Email tidak valid.' }, { status: 400 })
    console.error('resend_verification_failed', { reason: err.message })
    if (err.message === 'email_not_configured' || err.message === 'email_send_failed') return NextResponse.json({ error: 'Layanan email belum tersedia. Coba lagi nanti.' }, { status: 503 })
    return NextResponse.json({ error: 'Gagal mengirim ulang kode. Coba lagi sebentar.' }, { status: 500 })
  }
}
