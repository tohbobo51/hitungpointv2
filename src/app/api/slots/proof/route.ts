import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { attachProof, SlotError } from '@/lib/slot-service'
import { sessionDb, slotRegistrations } from '@/lib/session-db'
import { publicRegistrationView, readVisitorId, webOwner } from '../_shared'

export const dynamic = 'force-dynamic'

const PROOF_MAX_CHARS = 3_000_000

/** POST /api/slots/proof — kirim foto bukti transfer dari website (data URL) */
export async function POST(request: NextRequest) {
  const visitorId = readVisitorId(request)
  if (!visitorId) {
    return NextResponse.json(
      { error: 'Sesi browser tidak terbaca. Muat ulang halaman, lalu coba lagi.' },
      { status: 400 }
    )
  }
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const code = String(body?.code ?? '').trim().toUpperCase()
    const dataUrl = String(body?.dataUrl ?? '')
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      return NextResponse.json({ error: 'Kode pendaftaran belum benar.' }, { status: 400 })
    }
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > PROOF_MAX_CHARS) {
      return NextResponse.json(
        { error: 'Gambar bukti tidak valid. Pakai screenshot JPG/PNG dan coba lagi.' },
        { status: 400 }
      )
    }
    const [row] = await sessionDb
      .select({ id: slotRegistrations.id })
      .from(slotRegistrations)
      .where(eq(slotRegistrations.code, code))
      .limit(1)
    if (!row) {
      return NextResponse.json({ error: 'Pendaftaran tidak ditemukan. Cek kembali kodenya.' }, { status: 404 })
    }
    const { record } = await attachProof(row.id, { dataUrl }, webOwner(visitorId))
    return NextResponse.json({ registration: publicRegistrationView(record) })
  } catch (error) {
    if (error instanceof SlotError) {
      const status = error.code === 'TIDAK_ADA' || error.code === 'BUKAN_PEMILIK' ? 403 : 400
      return NextResponse.json({ error: error.message, code: error.code }, { status })
    }
    console.error('POST /api/slots/proof error:', error)
    return NextResponse.json({ error: 'Gagal mengirim bukti. Coba lagi.' }, { status: 500 })
  }
}
