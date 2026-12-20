import { NextRequest, NextResponse } from 'next/server'
import { memberSession, requestWhatsappVerification, verifyMemberWhatsapp } from '@/lib/public-account'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Sesi berakhir. Silakan masuk kembali.' }, { status: 401 })
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body.action !== 'string') return NextResponse.json({ error: 'Permintaan tidak valid.' }, { status: 400 })
  try {
    if (body.action === 'send') {
      if (typeof body.phone !== 'string') return NextResponse.json({ error: 'Masukkan nomor WhatsApp.' }, { status: 400 })
      const result = await requestWhatsappVerification(user.id, body.phone)
      return NextResponse.json({
        ok: true,
        challengeId: result.challengeId,
        remaining: result.remaining,
        cooldownSeconds: result.cooldownSeconds,
        message: 'Kode verifikasi dikirim ke WhatsApp.',
      })
    }
    if (body.action === 'verify') {
      const schema = await ensureDatabaseSchema()
      if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan. Coba lagi nanti.' }, { status: 503 })
      const challengeId = typeof body.challengeId === 'string' ? body.challengeId : ''
      const code = typeof body.code === 'string' ? body.code : ''
      await verifyMemberWhatsapp(user.id, challengeId, code)
      const fresh = await memberSession()
      return NextResponse.json({ ok: true, user: fresh, message: 'Nomor WhatsApp berhasil diverifikasi.' })
    }
    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 })
  } catch (error) {
    const message = (error as Error).message
    const response: Record<string, [string, number]> = {
      invalid_whatsapp: ['Nomor WhatsApp Indonesia tidak valid. Gunakan format 08… atau 62…', 400],
      invalid_code: ['Kode salah, kedaluwarsa, atau sudah mencapai batas percobaan.', 400],
      whatsapp_in_use: ['Nomor WhatsApp ini sudah terverifikasi pada akun lain.', 409],
      whatsapp_verified_locked: ['Nomor WhatsApp akun ini sudah terverifikasi dan tidak dapat diganti.', 409],
      resend_cooldown: ['Tunggu 1 menit sebelum mengirim ulang kode.', 429],
      rate_limited: ['Batas kirim kode 3 kali per jam sudah tercapai. Coba lagi dalam 1 jam.', 429],
      whatsapp_not_configured: ['Verifikasi WhatsApp belum dikonfigurasi oleh admin.', 503],
      whatsapp_send_failed: ['WhatsApp gagal mengirim kode. Periksa nomor dan coba lagi nanti.', 502],
      whatsapp_bot_offline: ['Bot WhatsApp sedang offline, kode belum dikirim. Coba lagi beberapa menit lagi.', 503],
      whatsapp_relay_unreachable: ['Server bot WhatsApp tidak dapat dihubungi dari website. Admin perlu memeriksa tunnel dan alamat relay.', 503],
      whatsapp_relay_unauthorized: ['Bot menolak permintaan website (token atau jam server tidak cocok). Admin perlu memeriksa BOTWA_OTP_TOKEN.', 503],
      whatsapp_not_registered: ['Nomor ini tidak terdaftar di WhatsApp. Periksa kembali nomornya.', 422],
    }
    const [errorText, status] = response[message] ?? ['Gagal memproses verifikasi WhatsApp.', 500]
    return NextResponse.json({ error: errorText }, { status })
  }
}
