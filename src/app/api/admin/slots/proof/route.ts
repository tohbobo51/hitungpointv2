import { NextRequest, NextResponse } from 'next/server'
import { downloadTelegramFile } from '@/lib/bot'
import { getRegistrationRecord } from '@/lib/slot-service'
import { requireAdmin } from '../_shared'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/slots/proof?id=... — gambar bukti pembayaran satu
 * pendaftaran (khusus admin yang sudah login). Untuk bukti Telegram,
 * gambar diambil dari server Telegram lewat file_id saat dibuka.
 */
export async function GET(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!id) return NextResponse.json({ error: 'Pendaftaran belum dipilih.' }, { status: 400 })
  try {
    const record = await getRegistrationRecord(id)
    if (!record || !record.hasProof) return NextResponse.json({ error: 'Bukti tidak ditemukan.' }, { status: 404 })
    const dataUrl = record.proofImage || (record.proofFileId ? await downloadTelegramFile(record.proofFileId) : null)
    if (!dataUrl) return NextResponse.json({ error: 'Bukti tidak dapat diambil.' }, { status: 404 })
    const comma = dataUrl.indexOf(',')
    const mime = /^data:([^;]+);/.exec(dataUrl.slice(0, comma))?.[1] || 'image/jpeg'
    const bytes = Buffer.from(dataUrl.slice(comma + 1), 'base64')
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': mime,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    console.error('GET /api/admin/slots/proof error:', error)
    return NextResponse.json({ error: 'Gagal mengambil gambar bukti.' }, { status: 500 })
  }
}
