import { NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { SessionError } from '@/lib/session-db'
import { SlotError, type SlotRegistrationRecord } from '@/lib/slot-service'

/** Cek login admin. Mengembalikan respons 401 bila belum login. */
export async function requireAdmin(): Promise<NextResponse | null> {
  if (await getAdminSession()) return null
  return NextResponse.json({ error: 'Akses ditolak. Silakan login.' }, { status: 401 })
}

/** Data pendaftaran untuk panel admin — TANPA isi gambar bukti (gambar diambil lewat /proof) */
export function registrationDto(r: SlotRegistrationRecord) {
  return {
    id: r.id,
    scheduleId: r.scheduleId,
    scheduleCode: r.scheduleCode,
    slotDate: r.slotDate,
    slotTime: r.slotTime,
    tournamentName: r.tournamentName,
    teamName: r.teamName,
    representative: r.representative,
    whatsappNumber: r.whatsappNumber,
    groupWhatsappNumber: r.groupWhatsappNumber,
    gameMode: r.gameMode,
    status: r.status,
    code: r.code,
    heldUntil: r.heldUntil ? r.heldUntil.toISOString() : null,
    overQuota: r.overQuota,
    hasProof: r.hasProof,
    proofSentAt: r.proofSentAt ? r.proofSentAt.toISOString() : null,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    decidedBy: r.decidedBy,
    rejectReason: r.rejectReason,
    createdAt: r.createdAt.toISOString(),
    slotNumber: r.slotNumber,
    maxSlots: r.maxSlots,
    fee: r.fee,
    userName: r.userName,
    userHandle: r.userHandle,
    userId: r.userId,
    provider: r.provider,
  }
}

/** Ubah error slot/sesi menjadi respons API yang ramah (404/409), selain itu 500 */
export function slotErrorResponse(error: unknown, logLabel: string): NextResponse {
  if (error instanceof SlotError) {
    return NextResponse.json({ error: error.message }, { status: error.code === 'TIDAK_ADA' ? 404 : 409 })
  }
  if (error instanceof SessionError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  console.error(`${logLabel} error:`, error)
  return NextResponse.json({ error: 'Gagal memproses daftar slot. Coba lagi.' }, { status: 500 })
}
