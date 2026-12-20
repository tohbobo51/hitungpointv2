import { NextRequest, NextResponse } from 'next/server'
import { allowMemberAttempt, captchaOkay, signup } from '@/lib/public-account'
export const dynamic = 'force-dynamic'
export async function POST(req: NextRequest) {
  try {
    const b = await req.json()
    if (!b || typeof b !== 'object' || typeof b.password !== 'string' || b.password.length > 128) return NextResponse.json({error:'Data tidak valid.'},{status:400})
    if (typeof b.password !== 'string' || b.password !== b.confirm) return NextResponse.json({error:'Konfirmasi password tidak cocok.'},{status:400})
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    if (!(await allowMemberAttempt('signup-ip',ip,8,3600))) return NextResponse.json({error:'Terlalu banyak percobaan. Coba lagi nanti.'},{status:429})
    if (!(await captchaOkay(b.captchaToken, ip))) return NextResponse.json({error:'Verifikasi CAPTCHA gagal.'},{status:400})
    await signup({username:String(b.username??''),email:String(b.email??''),password:String(b.password??'')})
    return NextResponse.json({ok:true,message:'Kode verifikasi dikirim ke email.',retryAfter:60})
  } catch(e) {
    const m=(e as Error).message
    if (m==='account_exists') return NextResponse.json({ok:true,message:'Jika data dapat digunakan, kode verifikasi akan dikirim.'},{status:202})
    if (m==='rate_limited') return NextResponse.json({error:'Batas pengiriman kode tercapai (3 kali per jam). Coba lagi nanti.'},{status:429})
    if (m==='invalid_input') return NextResponse.json({error:'Data tidak valid. Username 3–24 karakter (huruf kecil, angka, _), email benar, password minimal 6 karakter.'},{status:400})
    console.error('signup_failed', { reason: m })
    if (m==='email_not_configured'||m==='email_send_failed') return NextResponse.json({error:'Layanan email belum tersedia. Coba lagi nanti.'},{status:503})
    return NextResponse.json({error:'Pendaftaran gagal diproses di server. Coba lagi sebentar.'},{status:500})
  }
}
