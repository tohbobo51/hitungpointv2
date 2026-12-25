import { randomBytes } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { BINDERPAY_PAYMENT_EXPIRY_MINUTES, createBinderPayQris } from '@/lib/binderpay'
import { createIpaymuPayment } from '@/lib/ipaymu'
import { createMidtransSnap } from '@/lib/midtrans'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { binderpayPayments, ipaymuPayments, midtransPayments, newId, sessionDb } from '@/lib/session-db'

export interface BotPaymentInput {
  registrationId: string
  code: string
  teamName: string
  amount: number
  phone: string
  origin: string
}

export interface BotPaymentResult {
  gateway: 'binderpay' | 'ipaymu' | 'midtrans'
  paymentUrl?: string
  qr?: { url: string; content: string; total: number; fee: number; expiresAt: string }
}

/** Email cadangan untuk invoice bila peserta WhatsApp tidak punya akun. */
function invoiceEmail(phone: string): string {
  return `wa${phone.replace(/\D/g, '')}@mail.warungft.my.id`
}

/**
 * Membuat invoice gateway aktif untuk pendaftaran dari bot WhatsApp.
 * Pembayaran baru dianggap lunas setelah callback gateway terverifikasi.
 */
export async function createBotPayment(input: BotPaymentInput): Promise<BotPaymentResult | null> {
  const gateway = getActivePaymentGateway()
  const email = invoiceEmail(input.phone)
  const reference = `HP${input.code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
  const productionOrigin = process.env.PUBLIC_APP_URL?.trim().replace(/\/$/, '') || 'https://warungft.my.id'
  const origin = process.env.VERCEL_ENV === 'production' ? productionOrigin : input.origin

  if (gateway === 'binderpay') {
    if (input.amount < 100) throw new Error('Nominal pembayaran minimal Rp100 untuk QRIS BinderPay.')
    const [latest] = await sessionDb.select().from(binderpayPayments)
      .where(eq(binderpayPayments.registrationId, input.registrationId))
      .orderBy(desc(binderpayPayments.createdAt)).limit(1)
    if (latest?.status === 'PAID') throw new Error('Pembayaran pendaftaran ini sudah berhasil.')
    if (latest?.status === 'PENDING' && latest.kind === 'QRIS' && (latest.qrUrl || latest.qrContent) && latest.expiredAt && latest.expiredAt.getTime() > Date.now() + 15_000) {
      return { gateway: 'binderpay', qr: { url: latest.qrUrl ?? '', content: latest.qrContent ?? '', total: latest.payableAmount ?? latest.amount, fee: latest.feeAmount ?? 0, expiresAt: latest.expiredAt.toISOString() } }
    }
    if (latest?.status === 'CREATING' && Date.now() - latest.createdAt.getTime() < 2 * 60_000) {
      throw new Error('Invoice sedang dibuat. Tunggu sebentar lalu coba lagi.')
    }
    if (latest && ['CREATING', 'PENDING'].includes(latest.status)) {
      await sessionDb.update(binderpayPayments).set({ status: 'EXPIRED', updatedAt: new Date() }).where(eq(binderpayPayments.id, latest.id))
    }
    const id = newId()
    await sessionDb.insert(binderpayPayments).values({
      id,
      registrationId: input.registrationId,
      externalId: reference,
      email,
      amount: input.amount,
      status: 'CREATING',
      kind: 'QRIS',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    try {
      const result = await createBinderPayQris({
        externalId: reference,
        amount: input.amount,
        description: `Pendaftaran slot ${input.code} - ${input.teamName}`,
        validityMinutes: BINDERPAY_PAYMENT_EXPIRY_MINUTES,
      })
      await sessionDb.update(binderpayPayments).set({
        qrUrl: result.qrUrl || null,
        qrContent: result.qrContent || null,
        contractId: result.contractId,
        payableAmount: result.totalAmount,
        feeAmount: result.feeAmount,
        expiredAt: result.expiredAt,
        status: 'PENDING',
        updatedAt: new Date(),
      }).where(eq(binderpayPayments.id, id))
      return { gateway: 'binderpay', qr: { url: result.qrUrl, content: result.qrContent, total: result.totalAmount, fee: result.feeAmount, expiresAt: result.expiredAt.toISOString() } }
    } catch (error) {
      await sessionDb.update(binderpayPayments).set({ status: 'FAILED', updatedAt: new Date() })
        .where(eq(binderpayPayments.id, id)).catch(() => undefined)
      throw error
    }
  }

  if (gateway === 'ipaymu') {
    const id = newId()
    await sessionDb.insert(ipaymuPayments).values({ id, registrationId: input.registrationId, referenceId: reference, email, amount: input.amount, status: 'CREATING' })
    try {
      const result = await createIpaymuPayment({
        amount: input.amount,
        referenceId: reference,
        teamName: input.teamName,
        email,
        phone: input.phone,
        returnUrl: `${origin}/api/ipaymu/return?code=${input.code}`,
        cancelUrl: `${origin}/api/ipaymu/return?code=${input.code}`,
        notifyUrl: `${productionOrigin}/api/ipaymu/callback`,
      })
      await sessionDb.update(ipaymuPayments).set({ sessionId: result.sessionId, paymentUrl: result.url, status: 'PENDING', updatedAt: new Date() }).where(eq(ipaymuPayments.id, id))
      return { gateway: 'ipaymu', paymentUrl: result.url }
    } catch (error) {
      await sessionDb.update(ipaymuPayments).set({ status: 'FAILED', updatedAt: new Date() }).where(eq(ipaymuPayments.id, id)).catch(() => undefined)
      throw error
    }
  }

  if (gateway === 'midtrans') {
    const id = newId()
    await sessionDb.insert(midtransPayments).values({ id, registrationId: input.registrationId, orderId: reference, email, amount: input.amount, status: 'CREATING', createdAt: new Date(), updatedAt: new Date() })
    try {
      const snap = await createMidtransSnap({
        amount: input.amount,
        orderId: reference,
        teamName: input.teamName,
        email,
        notificationUrl: `${productionOrigin}/api/midtrans/notification`,
        finishUrl: `${origin}/daftar`,
      })
      await sessionDb.update(midtransPayments).set({ snapToken: snap.token, paymentUrl: snap.redirect_url, status: 'PENDING', updatedAt: new Date() }).where(eq(midtransPayments.id, id))
      return { gateway: 'midtrans', paymentUrl: snap.redirect_url }
    } catch (error) {
      await sessionDb.update(midtransPayments).set({ status: 'FAILED', updatedAt: new Date() }).where(eq(midtransPayments.id, id)).catch(() => undefined)
      throw error
    }
  }

  // Duitku belum didukung untuk penerbitan invoice dari bot WhatsApp.
  return null
}
