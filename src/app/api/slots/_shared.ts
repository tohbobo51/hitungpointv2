import { NextRequest } from 'next/server'
import type { SlotRegistrationRecord } from '@/lib/slot-service'

/** ID pengunjung web dari localStorage (header x-visitor-id): aman URL, 8-64 karakter */
export function readVisitorId(request: NextRequest): string | null {
  const raw = (request.headers.get('x-visitor-id') ?? '').trim()
  return /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : null
}

/** Pemilik pendaftaran web: pasangan yang dicek service saat kirim bukti / batal */
export function webOwner(visitorId: string) {
  return { provider: 'web', chatId: visitorId, userId: visitorId }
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
    hasProof: record.hasProof,
    proofSentAt: record.proofSentAt ? record.proofSentAt.toISOString() : null,
    decidedAt: record.decidedAt ? record.decidedAt.toISOString() : null,
    rejectReason: record.rejectReason,
    heldUntil: record.heldUntil ? record.heldUntil.toISOString() : null,
    scheduleId: record.scheduleId,
    scheduleCode: record.scheduleCode,
    slotDate: record.slotDate,
    slotTime: record.slotTime,
    tournamentId: record.tournamentId,
    tournamentName: record.tournamentName,
    fee: record.fee,
    createdAt: record.createdAt.toISOString(),
  }
}

export type PublicSlotRegistration = ReturnType<typeof publicRegistrationView>
