import type { SlotRegistrationRecord } from '@/lib/slot-service'

/** Pemilik pendaftaran web diturunkan dari sesi akun server-side, bukan header browser. */
export function webOwner(memberId: string) {
  return { provider: 'web', chatId: memberId, userId: memberId }
}

/** Ringkasan pendaftaran yang aman ditampilkan ke peserta (tanpa data internal chat) */
export function publicRegistrationView(record: SlotRegistrationRecord) {
  return {
    id: record.id,
    code: record.code,
    teamName: record.teamName,
    representative: record.representative,
    gameMode: record.gameMode,
    status: record.status,
    slotNumber: record.slotNumber,
    overQuota: record.overQuota,
    allocationNotice: record.allocationNotice,
    hasProof: record.hasProof,
    proofSentAt: record.proofSentAt ? record.proofSentAt.toISOString() : null,
    decidedAt: record.decidedAt ? record.decidedAt.toISOString() : null,
    rejectReason: record.rejectReason,
    heldUntil: record.heldUntil ? record.heldUntil.toISOString() : null,
    scheduleId: record.scheduleId,
    scheduleCode: record.scheduleCode,
    slotDate: record.slotDate,
    paidAt: record.paidAt ? record.paidAt.toISOString() : null,
    slotTime: record.slotTime,
    tournamentId: record.tournamentId,
    tournamentName: record.tournamentName,
    fee: record.fee,
    createdAt: record.createdAt.toISOString(),
  }
}

export type PublicSlotRegistration = ReturnType<typeof publicRegistrationView>
