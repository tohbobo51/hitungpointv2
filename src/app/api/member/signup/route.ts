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
    return NextResponse.json({ok:true,message:'Kode verifikasi dikirim ke email.'})
  } catch(e) { const m=(e as Error).message; const status=m==='account_exists'?202:m==='rate_limited'?429:m==='invalid_input'?400:503; return NextResponse.json({ok:status===202,message:status===202?'Jika data dapat digunakan, kode verifikasi akan dikirim.':undefined,error: status===503?'Layanan email belum tersedia. Coba lagi nanti.':m==='rate_limited'?'Batas pengiriman kode tercapai.':m==='invalid_input'?'Data tidak valid.':undefined},{status}) }
}
