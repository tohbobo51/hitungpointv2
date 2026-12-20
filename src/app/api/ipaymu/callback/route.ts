import { and, eq, ne } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { getIpaymuConfig, parseIpaymuCallbackBody, verifyIpaymuCallback } from '@/lib/ipaymu'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'
import { ipaymuPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { autoMoveAndApprove, decideRegistration } from '@/lib/slot-service'
export const dynamic = 'force-dynamic'
export async function POST(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({error:'Database belum siap.'},{status:503})
  let config
  try { config=getIpaymuConfig() } catch { return NextResponse.json({error:'iPaymu belum dikonfigurasi.'},{status:503}) }
  const raw=await request.text()
  if(raw.length>16_384) return NextResponse.json({error:'Payload terlalu besar.'},{status:413})
  const payload = parseIpaymuCallbackBody(raw, request.headers.get('content-type') ?? '')
  if (!payload) return NextResponse.json({error:'Payload callback tidak valid.'},{status:400})
  const signature=request.headers.get('x-signature') ?? request.headers.get('X-Signature') ?? ''
  if(!verifyIpaymuCallback(payload,signature,config.va,config.apiKey)){ console.error('[ipaymu-callback] signature tidak cocok',{keys:Object.keys(payload).sort().join(','),sigLen:signature.length,contentType:request.headers.get('content-type')}); return NextResponse.json({error:'Signature tidak valid.'},{status:401}) }
  const referenceValue = payload.referenceId ?? payload.reference_id
  const referenceId = typeof referenceValue === 'string' ? referenceValue.trim() : ''
  const status=typeof payload.status==='string'?payload.status.trim().toLowerCase():''
  const statusCode=String(payload.status_code ?? payload.statusCode ?? payload.transaction_status_code ?? '')
  const toAmount=(v:unknown)=>typeof v==='number'?v:typeof v==='string'&&/^\d+(?:\.0+)?$/.test(v)?Number(v):NaN
  // iPaymu can add a buyer fee to amount/total; sub_total is the invoice price we created (the body is signed).
  const subTotal=toAmount(payload.sub_total)
  const amount=Number.isSafeInteger(subTotal)?subTotal:toAmount(payload.amount ?? payload.total)
  if(!referenceId || !Number.isSafeInteger(amount)) return NextResponse.json({error:'Parameter transaksi tidak valid.'},{status:400})
  const paid=status==='berhasil' && statusCode==='1'
  try {
    const outcome=await sessionDb.transaction(async tx=>{
      const [payment]=await tx.select().from(ipaymuPayments).where(eq(ipaymuPayments.referenceId,referenceId)).for('update')
      if(!payment) return {notFound:true as const}
      if(payment.amount!==amount) return {amountMismatch:true as const}
      if(!paid){
        await tx.update(ipaymuPayments).set({status:status==='expired'?'EXPIRED':'FAILED',updatedAt:new Date()}).where(and(eq(ipaymuPayments.id,payment.id),ne(ipaymuPayments.status,'PAID')))
        return {ok:true as const}
      }
      const [reg]=await tx.select().from(slotRegistrations).where(eq(slotRegistrations.id,payment.registrationId)).for('update')
      if(payment.status==='PAID') {
        if(reg?.status==='MENUNGGU_VERIFIKASI'&&!reg.overQuota) return {ok:true as const,autoApprove:true,registrationId:reg.id}
        return {ok:true as const}
      }
      await tx.update(ipaymuPayments).set({status:'PAID',updatedAt:new Date()}).where(eq(ipaymuPayments.id,payment.id))
      if(!reg || reg.status==='DITERIMA') return {ok:true as const}
      if(reg.status==='MENUNGGU_BUKTI'||reg.status==='KEDALUWARSA'){
        const now=new Date(), slotStillHeld=reg.status==='MENUNGGU_BUKTI'&&reg.heldUntil!==null&&reg.heldUntil.getTime()>now.getTime()
        await tx.update(slotRegistrations).set({status:'MENUNGGU_VERIFIKASI',heldUntil:null,overQuota:!slotStillHeld,proofSentAt:now,updatedAt:now}).where(eq(slotRegistrations.id,reg.id))
        return {ok:true as const,autoApprove:slotStillHeld,overQuotaPaid:!slotStillHeld,registrationId:reg.id}
      }
      if(reg.status==='MENUNGGU_VERIFIKASI') return {ok:true as const,autoApprove:true,registrationId:reg.id}
      return {ok:true as const}
    })
    if('notFound' in outcome) return NextResponse.json({error:'Reference pembayaran tidak ditemukan.'},{status:404})
    if('amountMismatch' in outcome) return NextResponse.json({error:'Nominal transaksi tidak cocok.'},{status:400})
    if('autoApprove' in outcome&&outcome.autoApprove&&outcome.registrationId) try { await decideRegistration(outcome.registrationId,'TERIMA','ipaymu-callback') } catch(e) { console.error('iPaymu paid; registration approval failed, callback should retry:',e); return NextResponse.json({error:'Pembayaran tercatat; keputusan belum selesai.'},{status:500}) }
    if('overQuotaPaid' in outcome&&outcome.overQuotaPaid&&outcome.registrationId) await autoMoveAndApprove(outcome.registrationId,'ipaymu-pindah-otomatis')
    return NextResponse.json({status:'OK'})
  } catch(e) { console.error('iPaymu callback failed:',e); return NextResponse.json({error:'Callback belum dapat diproses.'},{status:500}) }
}
