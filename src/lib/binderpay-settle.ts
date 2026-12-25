import { eq } from 'drizzle-orm'
import { binderpayPayments, sessionDb, slotRegistrations } from '@/lib/session-db'
import { autoMoveAndApprove, decideRegistration, scheduleHasRoom } from '@/lib/slot-service'

export type BinderPayNextStatus = 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED'

export type SettleOutcome =
  | { kind: 'notFound' }
  | { kind: 'amountMismatch' }
  | { kind: 'ok'; paid: boolean }

/**
 * Satu-satunya jalur penyelesaian pembayaran BinderPay (callback maupun cek aktif).
 * Idempotent: transaksi + row lock, status terminal tidak dibuka kembali.
 */
export async function settleBinderPayment(
  externalId: string,
  nextStatus: BinderPayNextStatus,
  amount: number | null,
  callbackExternalId: string | null,
  actor: string,
): Promise<SettleOutcome> {
  const outcome = await sessionDb.transaction(async (tx) => {
    const [payment] = await tx.select().from(binderpayPayments)
      .where(eq(binderpayPayments.externalId, externalId)).for('update')
    if (!payment) return { notFound: true as const }
    if (amount === null || !Number.isSafeInteger(amount) || (amount !== payment.amount && amount !== payment.payableAmount)) return { amountMismatch: true as const }

    if (['PAID', 'EXPIRED', 'FAILED'].includes(payment.status) && nextStatus !== 'PAID') return { ok: true as const, paid: payment.status === 'PAID' }
    if (payment.status === 'PAID') return { ok: true as const, paid: true }
    await tx.update(binderpayPayments).set({
      status: nextStatus,
      ...(callbackExternalId ? { callbackExternalId } : {}),
      updatedAt: new Date(),
    }).where(eq(binderpayPayments.id, payment.id))
    if (nextStatus !== 'PAID') return { ok: true as const, paid: false }

    const [registration] = await tx.select().from(slotRegistrations)
      .where(eq(slotRegistrations.id, payment.registrationId)).for('update')
    if (!registration || registration.status === 'DITERIMA') return { ok: true as const, paid: true }
    if (registration.status === 'MENUNGGU_BUKTI' || registration.status === 'KEDALUWARSA') {
      const now = new Date()
      // Slot tidak ditahan sebelum bayar: yang menentukan adalah apakah jadwal masih punya tempat saat uang masuk.
      const slotStillHeld = await scheduleHasRoom(tx, registration.scheduleId)
      await tx.update(slotRegistrations).set({
        status: 'MENUNGGU_VERIFIKASI', heldUntil: null, overQuota: !slotStillHeld,
        proofSentAt: now, updatedAt: now,
      }).where(eq(slotRegistrations.id, registration.id))
      return { ok: true as const, paid: true, autoApprove: slotStillHeld, overQuotaPaid: !slotStillHeld, registrationId: registration.id }
    }
    if (registration.status === 'MENUNGGU_VERIFIKASI') return { ok: true as const, paid: true, autoApprove: true, registrationId: registration.id }
    return { ok: true as const, paid: true }
  })

  if ('notFound' in outcome) return { kind: 'notFound' }
  if ('amountMismatch' in outcome) return { kind: 'amountMismatch' }
  if ('autoApprove' in outcome && outcome.autoApprove && outcome.registrationId) {
    try { await decideRegistration(outcome.registrationId, 'TERIMA', actor) }
    catch (error) { console.error('BinderPay paid; registration approval requires retry:', error) }
  }
  if ('overQuotaPaid' in outcome && outcome.overQuotaPaid && outcome.registrationId) {
    await autoMoveAndApprove(outcome.registrationId, actor)
  }
  return { kind: 'ok', paid: outcome.paid }
}

export function mapBinderPayStatus(raw: string): BinderPayNextStatus | null {
  const value = raw.trim().toLowerCase()
  if (['paid', 'success', 'successful', 'settlement', 'settled'].includes(value)) return 'PAID'
  if (value === 'pending') return 'PENDING'
  if (value === 'expired') return 'EXPIRED'
  if (['cancelled', 'canceled', 'failed'].includes(value)) return 'FAILED'
  return null
}
