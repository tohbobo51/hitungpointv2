import { randomBytes } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { createIpaymuPayment } from '@/lib/ipaymu'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { duitkuPayments, ipaymuPayments, midtransPayments, newId, sessionDb, slotRegistrations, slotSchedules } from '@/lib/session-db'
import { memberSession } from '@/lib/public-account'
export const dynamic = 'force-dynamic'
export async function POST(request: NextRequest) {
  if (getActivePaymentGateway() !== 'ipaymu') return NextResponse.json({ error: 'Gateway pembayaran saat ini bukan iPaymu.' }, { status: 409 })
  const user = await memberSession()
  if (!user) return NextResponse.json({ error: 'Silakan masuk ke akun anggota.' }, { status: 401 })
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Database pembayaran belum siap.' }, { status: 503 })
  const body = await request.json().catch(() => null) as { code?: unknown; email?: unknown } | null
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : ''
  const profileEmail = typeof user.email === 'string' ? user.email.trim() : ''
  const requestedEmail = typeof body?.email === 'string' ? body.email.trim() : ''
  const email = profileEmail || requestedEmail
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return NextResponse.json({ error: 'Kode pendaftaran tidak valid.' }, { status: 400 })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) return NextResponse.json({ error: 'Masukkan email yang valid untuk pembayaran iPaymu.' }, { status: 400 })
  let pending: { id: string; referenceId: string; registrationId: string; amount: number; teamName: string; phone?: string; url?: string | null }
  try {
    pending = await sessionDb.transaction(async tx => {
      const [reg] = await tx.select().from(slotRegistrations).where(and(eq(slotRegistrations.code, code), eq(slotRegistrations.provider, 'web'), eq(slotRegistrations.chatId, user.id), eq(slotRegistrations.userId, user.id))).for('update')
      if (!reg) throw new Error('NOT_FOUND')
      if (reg.status !== 'MENUNGGU_BUKTI' || !reg.heldUntil || reg.heldUntil.getTime() <= Date.now()) throw new Error('NOT_PAYABLE')
      const [schedule] = await tx.select().from(slotSchedules).where(eq(slotSchedules.id, reg.scheduleId))
      if (!schedule || schedule.fee <= 0) throw new Error('FREE')
      const [duit] = await tx.select().from(duitkuPayments).where(eq(duitkuPayments.registrationId, reg.id)).orderBy(desc(duitkuPayments.createdAt)).limit(1)
      const [mid] = await tx.select().from(midtransPayments).where(eq(midtransPayments.registrationId, reg.id)).orderBy(desc(midtransPayments.createdAt)).limit(1)
      for (const other of [duit, mid]) if (other?.status === 'PAID' || (['PENDING','CREATING'].includes(other?.status ?? '') && Date.now()-other!.createdAt.getTime() < (other!.status === 'CREATING' ? 120_000 : 720_000))) throw new Error('OTHER_GATEWAY_PENDING')
      const [latest] = await tx.select().from(ipaymuPayments).where(eq(ipaymuPayments.registrationId, reg.id)).orderBy(desc(ipaymuPayments.createdAt)).limit(1)
      if (latest?.status === 'PAID') throw new Error('ALREADY_PAID')
      if (latest?.status === 'PENDING' && latest.paymentUrl && Date.now()-latest.createdAt.getTime() < 720_000) return { id: latest.id, referenceId: latest.referenceId, registrationId: reg.id, amount: latest.amount, teamName: reg.teamName, phone: reg.whatsappNumber ?? undefined, url: latest.paymentUrl }
      if (latest && ['PENDING','CREATING'].includes(latest.status)) await tx.update(ipaymuPayments).set({status:'EXPIRED',updatedAt:new Date()}).where(eq(ipaymuPayments.id,latest.id))
      const id = newId(), referenceId = `HP${code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
      await tx.insert(ipaymuPayments).values({id,registrationId:reg.id,referenceId,email,amount:schedule.fee,status:'CREATING'})
      return {id,referenceId,registrationId:reg.id,amount:schedule.fee,teamName:reg.teamName,phone:reg.whatsappNumber ?? undefined}
    })
  } catch (e) {
    const m = e instanceof Error ? e.message : ''
    if (m === 'NOT_FOUND') return NextResponse.json({error:'Pendaftaran tidak ditemukan di browser ini.'},{status:404})
    if (m === 'NOT_PAYABLE') return NextResponse.json({error:'Pendaftaran tidak lagi menunggu pembayaran.'},{status:409})
    if (m === 'FREE') return NextResponse.json({error:'Jadwal ini tidak memerlukan pembayaran.'},{status:400})
    if (m === 'ALREADY_PAID') return NextResponse.json({error:'Pembayaran pendaftaran ini sudah berhasil.'},{status:409})
    if (m === 'OTHER_GATEWAY_PENDING') return NextResponse.json({error:'Invoice gateway lain masih aktif atau sedang dibuat; selesaikan atau tunggu kedaluwarsa.'},{status:409})
    console.error('iPaymu payment preparation error', e); return NextResponse.json({error:'Gagal menyiapkan pembayaran.'},{status:500})
  }
  if (pending.url) return NextResponse.json({paymentUrl:pending.url})
  try {
    const origin = new URL(request.url).origin
    const result = await createIpaymuPayment({amount:pending.amount,referenceId:pending.referenceId,teamName:pending.teamName,email,phone:pending.phone,returnUrl:`${origin}/api/ipaymu/return?code=${code}`,cancelUrl:`${origin}/api/ipaymu/return?code=${code}`,notifyUrl:`${origin}/api/ipaymu/callback`})
    await sessionDb.update(ipaymuPayments).set({sessionId:result.sessionId,paymentUrl:result.url,status:'PENDING',updatedAt:new Date()}).where(eq(ipaymuPayments.id,pending.id))
    return NextResponse.json({paymentUrl:result.url,referenceId:pending.referenceId})
  } catch(e) {
    await sessionDb.update(ipaymuPayments).set({status:'FAILED',updatedAt:new Date()}).where(eq(ipaymuPayments.id,pending.id)).catch(()=>undefined)
    const m=e instanceof Error?e.message:''; if(m.includes('IPAYMU_VA')) return NextResponse.json({error:'iPaymu belum diaktifkan. Admin perlu mengisi IPAYMU_VA dan IPAYMU_API_KEY.'},{status:503})
    console.error('iPaymu create payment failed:',e); return NextResponse.json({error:'iPaymu gagal membuat checkout. Periksa konfigurasi merchant.'},{status:502})
  }
}
