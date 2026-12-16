import { NextRequest, NextResponse } from 'next/server'
import { getSlotConfig, listMyRegistrations } from '@/lib/slot-service'
import { publicRegistrationView, readVisitorId } from '../_shared'
import { ensureDatabaseSchema } from '@/lib/schema-bootstrap'

export const dynamic = 'force-dynamic'

/**
 * GET /api/slots/my — pendaftaran milik pengunjung web ini (terbaru dulu,
 * maksimal 10). Milik dien dari ID pengunjung di localStorage, sama cara
 * bot memakai pasangan provider+chatId. Gambar QRIS dikirim bila ada
 * pendaftaran yang masih menunggu bukti supaya bisa dibayar dari halaman ini.
 */
export async function GET(request: NextRequest) {
  const schema = await ensureDatabaseSchema()
  if (!schema.ok) return NextResponse.json({ error: 'Layanan pendaftaran sedang disiapkan. Coba lagi sebentar.' }, { status: 503 })
  const visitorId = readVisitorId(request)
  if (!visitorId) {
    return NextResponse.json(
      { error: 'Sesi browser tidak terbaca. Muat ulang halaman, lalu coba lagi.' },
      { status: 400 }
    )
  }
  try {
    const [records, config] = await Promise.all([
      listMyRegistrations('web', visitorId),
      getSlotConfig(),
    ])
    const needsQris = records.some((r) => r.status === 'MENUNGGU_BUKTI' || r.status === 'KEDALUWARSA')
    return NextResponse.json({
      registrations: records.map(publicRegistrationView),
      merchantName: config.merchantName,
      qrisImage: needsQris ? config.qrisImage : null,
    })
  } catch (error) {
    console.error('GET /api/slots/my error:', error)
    return NextResponse.json({ error: 'Gagal memuat pendaftaran Anda.' }, { status: 500 })
  }
}
