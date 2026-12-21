import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { createIpaymuPayment } from '@/lib/ipaymu'
import { createMidtransSnap } from '@/lib/midtrans'
import { getActivePaymentGateway } from '@/lib/payment-gateway'
import { ipaymuPayments, midtransPayments, newId, sessionDb } from '@/lib/session-db'

export interface BotPaymentInput {
  registrationId: string
  code: string
  teamName: string
  amount: number
  phone: string
  origin: string
}

export interface BotPaymentResult {
  gateway: 'ipaymu' | 'midtrans'
  paymentUrl: string
}

/** Email cadangan untuk invoice bila peserta WhatsApp tidak punya akun (gateway mewajibkan alamat email) */
function invoiceEmail(phone: string): string {
  return `wa${phone.replace(/\D/g, '')}@mail.warungft.my.id`
}

/**
 * Tautan pembayaran QRIS dari gateway aktif untuk pendaftaran lewat bot WhatsApp.
 * QRIS manual tidak dipakai. Bila gateway aktif bukan iPaymu/Midtrans, mengembalikan null.
 * Pelunasan diproses callback gateway yang sama dengan pendaftaran lewat web (otomatis diterima).
 */
export async function createBotPayment(input: BotPaymentInput): Promise<BotPaymentResult | null> {
  const gateway = getActivePaymentGateway()
  const email = invoiceEmail(input.phone)
  const reference = `HP${input.code}${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`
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
        returnUrl: `${input.origin}/api/ipaymu/return?code=${input.code}`,
        cancelUrl: `${input.origin}/api/ipaymu/return?code=${input.code}`,
        notifyUrl: `${input.origin}/api/ipaymu/callback`,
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
      const notificationOrigin = process.env.VERCEL_ENV === 'production' ? 'https://warungft.my.id' : input.origin
      const snap = await createMidtransSnap({
        amount: input.amount,
        orderId: reference,
        teamName: input.teamName,
        email,
        notificationUrl: `${notificationOrigin}/api/midtrans/notification`,
        finishUrl: `${input.origin}/daftar`,
      })
      await sessionDb.update(midtransPayments).set({ snapToken: snap.token, paymentUrl: snap.redirect_url, status: 'PENDING', updatedAt: new Date() }).where(eq(midtransPayments.id, id))
      return { gateway: 'midtrans', paymentUrl: snap.redirect_url }
    } catch (error) {
      await sessionDb.update(midtransPayments).set({ status: 'FAILED', updatedAt: new Date() }).where(eq(midtransPayments.id, id)).catch(() => undefined)
      throw error
    }
  }
  return null
}
