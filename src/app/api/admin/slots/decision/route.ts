import { NextRequest, NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/auth'
import { cancelRegistration, decideRegistration, getRegistrationRecord } from '@/lib/slot-service'
import { notifySlotDecision } from '@/lib/bot-slots'
import { registrationDto, requireAdmin, slotErrorResponse } from '../_shared'

export const dynamic = 'force-dynamic'

/**
 * POST /api/admin/slots/decision — putusan admin dari panel web.
 * Body: { id, action: 'TERIMA' | 'TOLAK' | 'BATAL', reason? }
 * TERIMA: tim masuk Daftar Tim Resmi seri tujuan. TOLAK: alasan wajib,
 * slot dibuka kembali. BATAL: batalkan pendaftaran yang masih aktif.
 * Putusan yang sama tetap hanya dihitung sekali (juga terhadap tombol bot).
 */
export async function POST(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = (await request.json()) as { id?: unknown; action?: unknown; reason?: unknown }
    const id = String(body.id ?? '')
    const action = String(body.action ?? '')
    const reason = typeof body.reason === 'string' ? body.reason : undefined
    if (!id) return NextResponse.json({ error: 'Pendaftaran belum dipilih.' }, { status: 400 })
    const actor = `admin web (${(await getAdminSession())?.email ?? 'admin'})`

    let record
    if (action === 'TERIMA' || action === 'TOLAK') {
      record = (await decideRegistration(id, action, actor, reason)).record
    } else if (action === 'BATAL') {
      record = await cancelRegistration(id, { kind: 'admin', actor })
    } else {
      return NextResponse.json({ error: 'Putusan tidak dikenal.' }, { status: 400 })
    }

    // Beri tahu peserta & perbarui pesan bukti di bot (best-effort —
    // kegagalan kirim tidak membatalkan putusan yang sudah tersimpan,
    // tapi dilaporkan ke layar admin)
    let participantNotified = false
    try {
      participantNotified = (await notifySlotDecision(record)).participantNotified
    } catch (notifyError) {
      console.error('Notifikasi putusan slot gagal:', notifyError)
    }
    const fresh = (await getRegistrationRecord(id)) ?? record
    return NextResponse.json({ registration: registrationDto(fresh), participantNotified })
  } catch (error) {
    return slotErrorResponse(error, 'POST /api/admin/slots/decision')
  }
}
