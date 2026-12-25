import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { fetchBinderPayLinkStatus, mapQrisStatus, queryBinderPayQris } from '@/lib/binderpay'
import { mapBinderPayStatus, settleBinderPayment } from '@/lib/binderpay-settle'
import { binderpayPayments, sessionDb, slotRegistrations } from '@/lib/session-db'

const MIN_INTERVAL_MS = 8_000
const MAX_PER_CALL = 3

/**
 * Cadangan callback: cek status payment link BinderPay milik pendaftaran yang masih menunggu bayar.
 * Dipanggil saat pengguna membuka/menyegarkan daftar pendaftaran. Tidak pernah melempar error.
 */
export async function reconcileBinderPayForUser(userId: string, force = false): Promise<void> {
  try {
    const regs = await sessionDb.select({ id: slotRegistrations.id }).from(slotRegistrations)
      .where(and(eq(slotRegistrations.userId, userId), inArray(slotRegistrations.status, ['MENUNGGU_BUKTI', 'KEDALUWARSA'])))
      .orderBy(desc(slotRegistrations.createdAt)).limit(10)
    if (!regs.length) return
    const cutoff = new Date(Date.now() - (force ? 0 : MIN_INTERVAL_MS))
    const pending = await sessionDb.select().from(binderpayPayments)
      .where(and(inArray(binderpayPayments.registrationId, regs.map((r) => r.id)), eq(binderpayPayments.status, 'PENDING'), lt(binderpayPayments.updatedAt, cutoff)))
      .orderBy(desc(binderpayPayments.createdAt)).limit(MAX_PER_CALL)
    for (const payment of pending) {
      if (payment.kind !== 'QRIS' && !payment.linkId) continue
      // Tandai waktu cek lebih dulu supaya refresh berulang tidak membanjiri BinderPay.
      await sessionDb.update(binderpayPayments).set({ updatedAt: new Date() }).where(eq(binderpayPayments.id, payment.id))
      if (payment.kind === 'QRIS') {
        const qr = await queryBinderPayQris(payment.externalId, payment.contractId)
        if (!qr) continue
        const nextQr = mapQrisStatus(qr.statusCode)
        if (nextQr === 'PENDING') continue
        const outcome = await settleBinderPayment(payment.externalId, nextQr, qr.amount ?? payment.payableAmount ?? payment.amount, null, 'binderpay-cek-qris')
        if (outcome.kind === 'amountMismatch') console.warn('BinderPay QRIS check: nominal tidak cocok', payment.externalId)
        continue
      }
      const remote = await fetchBinderPayLinkStatus(payment.linkId as string)
      if (!remote) continue
      if (remote.externalId && remote.externalId !== payment.externalId) continue
      const next = mapBinderPayStatus(remote.status)
      if (!next || next === 'PENDING') continue
      // Jumlah dari API dipakai bila ada; bila tidak ada, tagihan dibuat tanpa fee sehingga sama dengan nominal lokal.
      const amount = remote.amount ?? payment.amount
      const result = await settleBinderPayment(payment.externalId, next, amount, null, 'binderpay-cek-aktif')
      if (result.kind === 'amountMismatch') console.warn('BinderPay status check: nominal tidak cocok', payment.externalId)
    }
  } catch (error) {
    console.warn('BinderPay reconcile failed:', error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * Konfirmasi server-ke-server untuk callback yang tidak membawa nominal
 * (payload webhook payment link hanya event/link_id/external_id/status/paid_at).
 * Mengembalikan status + nominal dari API BinderPay, atau null bila tidak bisa dipastikan.
 */
export async function confirmBinderPayByExternalId(externalId: string): Promise<{ status: ReturnType<typeof mapBinderPayStatus>; amount: number } | null> {
  const [payment] = await sessionDb.select().from(binderpayPayments).where(eq(binderpayPayments.externalId, externalId)).limit(1)
  if (!payment?.linkId) return null
  const remote = await fetchBinderPayLinkStatus(payment.linkId)
  if (!remote || (remote.externalId && remote.externalId !== payment.externalId)) return null
  return { status: mapBinderPayStatus(remote.status), amount: remote.amount ?? payment.amount }
}
